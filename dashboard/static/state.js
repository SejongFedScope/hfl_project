const state = {exp: null, compare_exp: null, compare_manual: false, exp_info: {}, round: 1, hover: null, pinned: null, bundle: null, compare_bundle: null, tab: "overview"};  // hover·pinned = {type: "edge"|"client"|"digit", id}
const listeners = [];
const charts = {};

function subscribe(fn, tab = "overview") { listeners.push([fn, tab]); }  // 패널마다 render 함수 등록 (tab = 그 패널이 있는 탭, "all" = 항상)
function notify() { listeners.forEach(([fn, tab]) => { if (tab === "all" || tab === state.tab) fn(state); }); }  // 안 보이는 탭은 그리지 않음

function set_tab(tab) {  // 개요 / 심층 분석 / 실험 실행. 선택 상태(라운드·고정)는 개요·분석이 같이 씀
  state.tab = tab;
  history.replaceState(null, "", tab === "overview" ? location.pathname : "#" + tab);  // 새로고침해도 같은 탭
  document.body.dataset.tab = tab;  // 실험 실행 탭에서는 KPI·범례 숨김 (style.css)
  document.querySelectorAll("[data-tab]").forEach(el => { el.hidden = el.dataset.tab !== tab; });
  document.querySelectorAll("[data-tab-btn]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tabBtn === tab)));
  Object.values(charts).forEach(c => c.resize());  // 숨어 있던 동안 크기가 0 이 된 차트를 다시 맞춤
  notify();
}

function css_var(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

const DESIGN_W = 1920, DESIGN_H = 1080;  // 화면은 이 크기 기준으로 짜고, 실제 화면에 맞춰 통째로 늘리고 줄임
let fit = 1;
function fit_screen() {  // 어느 해상도·프로젝터에서도 같은 배치 (스크롤·잘림 없음). zoom 은 ECharts 클릭 좌표가 어긋나서 transform 사용
  fit = Math.min(innerWidth / DESIGN_W, innerHeight / DESIGN_H);
  Object.assign(document.body.style, {transformOrigin: "0 0", transform: `scale(${fit})`, width: `${innerWidth / fit}px`, height: `${innerHeight / fit}px`});
}

function chart_of(id) {  // 패널 div 하나 = ECharts 인스턴스 하나
  if (!charts[id]) {
    const el = document.getElementById(id);
    charts[id] = echarts.init(el, null, {devicePixelRatio: (window.devicePixelRatio || 1) * Math.max(1, fit)});  // 크게 늘린 화면에서도 선명하게
    new ResizeObserver(() => charts[id].resize()).observe(el);  // 핵심 결과 줄·표 길이 때문에 칸 크기가 바뀌어도 차트가 따라감
  }
  return charts[id];
}
window.addEventListener("resize", () => {
  fit_screen();
  Object.values(charts).forEach(c => c.resize());
  notify();  // 칸 크기에 따라 숫자 표시 여부가 바뀌는 패널이 있어서 다시 그림
});

function esc(s) {  // 툴팁은 HTML 이라 로그 값을 그대로 넣지 않음
  return String(s).replace(/[&<>"']/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[ch]));
}

function bind_focus(chart, target_of) {  // 패널 공통: 올림 = 강조, 클릭 = 고정
  if (chart.__bound) return;
  chart.__bound = true;
  chart.on("mouseover", p => { const t = target_of(p, false); if (t) set_hover(t); });
  chart.on("mouseout", () => set_hover(null));
  chart.on("click", p => { const t = target_of(p, true); if (t) set_pin(t); });  // target_of 두 번째 인자 = 클릭인지
}

const DIM = 0.2;  // 강조 대상이 아닌 것의 불투명도

function base_text() {
  return {fontFamily: "Pretendard, system-ui, sans-serif", fontSize: 13, color: css_var("--text-secondary")};
}

function set_status(text, is_error) {
  const el = document.getElementById("status");
  el.textContent = text;
  el.title = text;  // 머리말이 좁아 … 로 잘려도 마우스 올리면 전체
  el.classList.toggle("error", Boolean(is_error));
}

async function fetch_json(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} 응답 ${res.status}`);
  return res.json();
}

function client_edge(b) {  // {C1: "E1", ...} (미배정 클라는 없음)
  const out = {};
  for (const [e, cs] of Object.entries(b.assignment.assignment)) cs.forEach(c => { out[c] = e; });
  return out;
}

function nsort(xs) { return [...xs].sort((a, b) => a.localeCompare(b, undefined, {numeric: true})); }  // C2 < C10

function edges_of(b) { return nsort(Object.keys(b.assignment.assignment)); }

function edge_color(e) {  // 엣지 순서대로 파랑·청록·보라, 4번째부터는 회색 (이름 라벨이 항상 같이 붙음)
  const i = state.bundle ? edges_of(state.bundle).indexOf(e) : -1;
  return css_var(["--e1", "--e2", "--e3"][i] || "--text-muted");
}

const ZOOM = 1.6;  // '크게 보기' 패널의 글자·점·선·여백 배율
const ZOOM_KEYS = new Set(["fontSize", "symbolSize", "itemWidth", "itemHeight", "nodeWidth", "nodeGap", "distance", "borderWidth", "nameGap",
  "left", "right", "top", "bottom"]);

function zoom_option(o, k, parent) {  // 옵션 안 숫자 크기만 k 배 (함수·글자·"50%" 같은 값은 그대로, 선 두께는 lineStyle.width 만)
  if (Array.isArray(o)) return o.map(x => zoom_option(x, k, parent));
  if (!o || typeof o !== "object") return o;
  const out = {};
  for (const [key, v] of Object.entries(o)) {
    const sized = typeof v === "number" && (ZOOM_KEYS.has(key) || (key === "width" && parent === "lineStyle"));
    out[key] = sized ? v * k : key === "data" || key === "value" ? v : zoom_option(v, k, key);  // 데이터 값은 건드리지 않음
  }
  return out;
}

function draw(chart, option) {  // 매번 비우고 처음부터 그림
  chart.clear();  // ECharts 트리는 노드 수가 줄어드는 갱신에서 내부 오류(__edge)가 나서 이전 그림과 비교 자체를 안 하게 함
  const zoomed = chart.getDom().closest(".panel.zoomed");
  if (zoomed && option.series) option.series = [].concat(option.series).map(sr => ({...sr, data: sr.data && sr.data.map(d => zoom_option(d, ZOOM))}));
  if (!zoomed) return chart.setOption(option);
  const big = zoom_option(option, ZOOM);
  const fill = (o, key) => [].concat(o || []).forEach(x => { x[key] = {...(x[key] || {})}; if (x[key].fontSize === undefined) x[key].fontSize = 12 * ZOOM; });  // 크기를 안 적은 글자(기본 12)도 키움
  fill(big.xAxis, "axisLabel");
  fill(big.yAxis, "axisLabel");
  fill(big.legend, "textStyle");
  big.textStyle = {...(big.textStyle || {}), fontSize: (big.textStyle && big.textStyle.fontSize) || 12 * ZOOM};
  chart.setOption(big);
}

function toggle_zoom(panel) {  // 패널 크게 보기 ↔ 원래 자리 (글자가 작아 발표 화면에서 안 읽힐 때)
  Object.values(charts).forEach(c => c.dispatchAction({type: "hideTip"}));  // 남은 툴팁이 크기가 바뀐 차트를 가리키며 오류 내지 않게
  const open = document.querySelector(".panel.zoomed");
  if (open) {
    open.classList.remove("zoomed");
    open.querySelector("[data-zoom]").textContent = "⤢ 크게";
    document.getElementById("zoom_backdrop").hidden = true;
  }
  if (panel && panel !== open) {
    panel.classList.add("zoomed");
    const btn = panel.querySelector("[data-zoom]");
    btn.textContent = "✕ 닫기";
    btn.focus();
    document.getElementById("zoom_backdrop").hidden = false;
  }
  requestAnimationFrame(() => { Object.values(charts).forEach(c => c.resize()); notify(); });  // 새 크기·배율로 다시 그림
}

function is_measured(x) { return x.kind !== "injected"; }  // 명세: 측정값과 일부러 넣은 시험 기록을 구분

function same_target(a, b) { return a && b && a.type === b.type && a.id === b.id; }

function focus_target() { return state.pinned || state.hover; }

function lit() {  // 지금 강조할 클라·엣지·숫자 묶음, 강조 대상이 없으면 null
  const t = focus_target();
  const b = state.bundle;
  if (!t || !b) return null;
  const ce = client_edge(b);
  const clients = new Set(), edges = new Set(), digits = new Set();
  if (t.type === "edge") {
    edges.add(t.id);
    Object.keys(ce).filter(c => ce[c] === t.id).forEach(c => clients.add(c));
  } else if (t.type === "client") {
    clients.add(t.id);
    edges.add(ce[t.id]);
  } else if (t.type === "digit") {
    digits.add(t.id);
    for (const [c, info] of Object.entries(b.split.clients)) {
      if (info.digit_counts[t.id] > 0) { clients.add(c); edges.add(ce[c]); }
    }
  }
  if (t.type !== "digit") {
    clients.forEach(c => b.split.clients[c].digit_counts.forEach((n, d) => { if (n > 0) digits.add(d); }));
  }
  return {clients, edges, digits};
}

function describe(t) {
  const b = state.bundle;
  if (t.type === "edge") return `${t.id} + 소속 클라 ${b.assignment.assignment[t.id].length}`;
  if (t.type === "client") return `${t.id} (${client_edge(b)[t.id]})`;
  return `숫자 ${t.id} 보유 클라`;
}

function set_hover(target) {  // 마우스 올림 = 모든 패널 임시 강조
  if (state.pinned || same_target(state.hover, target) || (!state.hover && !target)) return;
  state.hover = target;
  notify();
}

function set_pin(target) {  // 클릭 = 고정 + 상단 칩, 같은 걸 다시 클릭하면 해제
  if (same_target(state.pinned, target)) return clear_pin();
  state.pinned = target;
  state.hover = null;
  const chip = document.getElementById("pin_chip");
  chip.textContent = `고정: ${describe(target)}  ✕`;
  chip.hidden = false;
  notify();
}

function clear_pin() {  // Esc / 칩 ✕ = 해제
  if (!state.pinned) return;
  state.pinned = null;
  document.getElementById("pin_chip").hidden = true;
  notify();
}

function done_rounds(b) {  // 중앙 집계까지 끝난 라운드 수 (중간에 죽은 실험은 계획보다 적음)
  return b.train.filter(x => x.target === "global").reduce((m, x) => Math.max(m, x.round), 0);
}

function update_round_label() {
  const b = state.bundle;
  const el = document.getElementById("round_label");
  if (!b) { el.textContent = "라운드 – / –"; return; }
  const done = done_rounds(b), plan = b.config.rounds;
  el.textContent = done < plan ? `라운드 ${state.round} / ${done} (계획 ${plan}, 끝난 라운드까지만)` : `라운드 ${state.round} / ${plan}`;
}

function render_legend(b) {  // 범례의 엣지 목록은 실험 설정에서 만듦 (엣지 수가 바뀌어도 맞게)
  const group = document.getElementById("legend_edges");
  const keys = edges_of(b).map(e => {
    const span = document.createElement("span");
    span.className = "key";
    const dot = document.createElement("i");
    dot.className = "dot";
    dot.style.background = edge_color(e);
    span.append(dot, e);
    return span;
  });
  const title = document.createElement("b");
  title.textContent = "엣지";
  group.replaceChildren(title, ...keys);
}

function set_round(r) {
  if (!state.bundle) return;
  state.round = Math.max(1, Math.min(r, Math.max(1, done_rounds(state.bundle))));
  document.getElementById("round").value = state.round;
  update_round_label();
  notify();
}

async function load_bundle(exp) {  // 4.2 로그 API → state.bundle
  set_status(`${exp} 불러오는 중…`);
  try {
    state.bundle = await fetch_json(`/api/${encodeURIComponent(exp)}/bundle`);
  } catch (err) {
    set_status(`로그를 불러오지 못함: ${err.message}. 대시보드 서버가 켜져 있는지 확인하세요.`, true);
    return;
  }
  state.exp = exp;
  state.pinned = null;
  state.hover = null;
  document.getElementById("pin_chip").hidden = true;
  const done = done_rounds(state.bundle);
  document.getElementById("round").max = Math.max(1, done);
  render_legend(state.bundle);
  set_status(state.bundle.ended ? ended_text(exp, state.bundle)
    : done ? "" : `${exp}: 아직 끝난 라운드가 없음 (학습·통신 기록 없음). 배정·데이터 분포만 표시`, done === 0 && !live_on());
  set_round(unfinished(state.bundle) ? done : state.round);  // 실행 중인 실험은 마지막 라운드부터 → 새 라운드를 따라감
  update_live_status();
}

// 실행 중 화면 갱신 (명세 심화): 아직 덜 끝난 실험이면 2초마다 로그를 다시 받아 바뀐 것만 반영
const LIVE_MS = 2000;
let polling = false;

function live_on() { return document.getElementById("live").checked; }

function unfinished(b) { return b && !b.ended && done_rounds(b) < b.config.rounds; }  // 화면에서 중지·실패한 실험(ended)은 더 안 늘어남

function ended_text(exp, b) {
  const why = {stopped: "중지함", failed: "실행 실패", interrupted: "중간에 끊김"}[b.ended.reason] || "멈춤";
  return `${exp}: ${why} (계획 ${b.config.rounds}라운드 중 ${done_rounds(b)}라운드까지)`;
}

function update_live_status() {
  const b = state.bundle;
  if (!b || !live_on() || !unfinished(b)) return;
  set_status(`실행 중으로 보임 · 끝난 라운드 ${done_rounds(b)}/${b.config.rounds} · ${LIVE_MS / 1000}초마다 자동 갱신`);
}

function exp_method(e) { return String(e).split("_")[1]; }  // exp_<배정방식>_seed..

function exp_label(e) {  // run-20261124-110040/exp_pref_seed42_fault → "화면 실행 11/24 11:00 · 선호 · 시드 42 · 지연·중단"
  const m = /^(?:run-\d{4}(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-(\d+))?\/)?exp_([a-z]+)_seed(\d+)((?:_(?:inject|fault))*)$/.exec(e);
  if (!m) return e;
  const [, mo, d, hh, mi, ss, k, method, seed, tail] = m;  // 같은 분에 돌린 실행도 구분되게 초·순번까지
  const info = state.exp_info[e] || {};  // 기본 설정과 다른 값·중지 여부 (/api/experiments/info) → 같은 설정 이름이 여러 개여도 구분
  return (mo ? `화면 실행 ${mo}/${d} ${hh}:${mi}:${ss}${k ? ` (${k})` : ""} · ` : "") + ({pref: "선호", random: "무작위"}[method] || method) + ` · 시드 ${seed}` +
    (tail.includes("inject") ? " · 결함 주입" : "") + (tail.includes("fault") ? " · 지연·중단" : "") + (info.tag ? ` · ${info.tag}` : "") +
    (info.ended ? ` · ${{stopped: "중지", failed: "실패", interrupted: "끊김"}[info.ended] || "멈춤"} R${info.done}` : "");
}

function is_variant(e) { return /_(inject|fault)/.test(e); }  // 결함 주입·지연·중단 실험

function exp_seed(e) { const m = /_seed(\d+)/.exec(e); return m ? m[1] : null; }

function default_compare(exp, exps) {  // 결함·지연 실험 → 꼬리표를 하나씩 뗀 실험, 기본 실험 → 시드가 같고 배정 방식이 다른 실험
  const folder = e => (e.includes("/") ? e.split("/")[0] + "/" : "");
  const bare = e => e.slice(folder(e).length);
  const info = e => state.exp_info[e] || {};
  const good = e => info(e).key === info(exp).key && !info(e).ended && info(e).done >= info(e).rounds;  // 설정이 같고 끝까지 돈 실험
  const near = list => [...list.filter(e => folder(e) === folder(exp)), ...list.filter(e => !folder(e)),
    ...list.filter(e => folder(e) && folder(e) !== folder(exp)).reverse()];  // 같은 실행 → 기존 실험 → 최근 실행
  const pick = list => { const l = near(list.filter(e => e !== exp)); return l.find(good) ?? l[0]; };
  for (let n = bare(exp); /_(inject|fault)$/.test(n);) {  // exp_pref_seed42_inject_fault → _inject → 기본
    n = n.replace(/_(inject|fault)$/, "");
    const hit = pick(exps.filter(e => bare(e) === n));
    if (hit) return hit;
  }
  const same_seed = exps.filter(e => exp_seed(e) === exp_seed(exp) && exp_method(e) !== exp_method(exp));
  return pick(same_seed.filter(e => !is_variant(e))) ?? pick(same_seed) ?? exps.find(e => e !== exp) ?? exp;  // 맞는 게 없으면 아무거나 (설정이 다르면 비교 패널이 그렇다고 알림)
}

function auto_compare() {  // 사용자가 비교 실험을 직접 고른 적이 없으면 지금 실험에 맞는 비교 실험으로
  if (state.compare_manual || !state.exp) return;
  const cmp = document.getElementById("compare_exp");
  const want = default_compare(state.exp, [...cmp.options].map(o => o.value));
  if (want !== state.compare_exp) { cmp.value = want; load_compare(want); }
}

async function refresh_exp_info() {  // 실험 이름(설정 차이·중지)과 비교 실험 고르기에 쓰는 정보를 다시 받아 이름을 고침
  try { state.exp_info = await fetch_json("/api/experiments/info"); } catch (err) { return; }
  for (const id of ["exp", "compare_exp"]) for (const o of document.getElementById(id).options) o.textContent = exp_label(o.value);
}

async function add_new_experiments(exps) {  // 실행 중에 새로 생긴 실험을 선택 상자에 추가
  let added = false;
  for (const id of ["exp", "compare_exp"]) {
    const sel = document.getElementById(id);
    const have = new Set([...sel.options].map(o => o.value));
    exps.filter(e => !have.has(e)).forEach(e => { sel.add(new Option(exp_label(e), e)); added = true; });
  }
  const moving = Object.values(state.exp_info).some(x => !x.ended && x.done < x.rounds);  // 실행 중인 실험이 끝나거나 멈추면 이름·비교 후보가 바뀜
  if (added || moving) await refresh_exp_info();
  auto_compare();  // 처음엔 실험이 하나뿐이라 자기와 비교 중 → 맞는 실험이 생기면 바꿈
}

async function poll() {
  if (polling || !live_on()) return;
  polling = true;
  try {
    await add_new_experiments(await fetch_json("/api/experiments"));
    const b = state.bundle;
    if (unfinished(b)) {
      const exp = state.exp;
      const nb = await fetch_json(`/api/${encodeURIComponent(exp)}/bundle`);
      if (state.exp !== exp) return;  // 받는 사이에 다른 실험으로 바뀌었으면 버림
      if (nb.ended || nb.train.length !== b.train.length || nb.comm.length !== b.comm.length) {
        const follow = state.round >= done_rounds(b);  // 마지막 라운드를 보고 있었으면 새 라운드를 따라감
        state.bundle = nb;
        const done = done_rounds(nb);
        document.getElementById("round").max = Math.max(1, done);
        if (follow) state.round = Math.max(1, done);
        set_round(state.round);  // 라벨·슬라이더 맞추고 다시 그림 (고정한 대상은 그대로)
        set_status(nb.ended ? ended_text(exp, nb) : unfinished(nb) ? "" : `${exp}: 실행 끝 (${done}라운드)`);
      }
      update_live_status();
    }
    if (unfinished(state.compare_bundle)) {
      const cmp = state.compare_exp;
      const cb = await fetch_json(`/api/${encodeURIComponent(cmp)}/bundle`);
      if (state.compare_exp === cmp) { state.compare_bundle = cb; notify(); }  // 받는 사이에 비교 실험이 바뀌었으면 버림
    }
  } catch (err) {
    set_status(`자동 갱신 실패: ${err.message} (서버가 꺼졌으면 다시 켜세요)`, true);
  } finally {
    polling = false;
  }
}

async function load_compare(exp) {  // ④ 배정 방식 비교용 두 번째 실험
  try {
    state.compare_bundle = await fetch_json(`/api/${encodeURIComponent(exp)}/bundle`);
    state.compare_exp = exp;
  } catch (err) {
    state.compare_bundle = null;  // 예전 비교 실험이 남아 있으면 선택 상자와 내용이 달라짐
    state.compare_exp = exp;
    set_status(`비교 실험을 불러오지 못함: ${err.message}`, true);
  }
  notify();
}

async function init() {
  fit_screen();
  await Promise.race([document.fonts.ready, new Promise(ok => setTimeout(ok, 800))]);  // 글꼴을 기다리되 최대 0.8초 (인터넷이 막혀도 화면은 뜸)
  let exps;
  try {
    exps = await fetch_json("/api/experiments");
  } catch (err) {
    set_status(`실험 목록을 불러오지 못함: ${err.message}`, true);
    return;
  }
  document.querySelectorAll("[data-tab-btn]").forEach(b => { b.onclick = () => { toggle_zoom(null); set_tab(b.dataset.tabBtn); }; });  // 로그가 없어도 실험 실행 탭은 씀
  document.addEventListener("click", ev => { const z = ev.target.closest("[data-zoom]"); if (z) toggle_zoom(z.closest(".panel")); });
  document.addEventListener("dblclick", ev => { const h = ev.target.closest(".panel > h3"); if (h && h.querySelector("[data-zoom]")) toggle_zoom(h.closest(".panel")); });  // 제목 두 번 클릭도
  const backdrop = Object.assign(document.createElement("div"), {id: "zoom_backdrop", hidden: true});
  backdrop.onclick = () => toggle_zoom(null);
  document.body.append(backdrop);
  const start_tab = ["analysis", "algo", "run"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "overview";
  if (!exps.length) {
    set_tab(start_tab);
    document.getElementById("kpi").innerHTML = '<p class="empty">로그가 없습니다. 실험을 먼저 돌리거나 <code>python -m dashboard.app --sample</code> 로 시험 로그를 보세요. 실험이 시작되면 자동으로 열립니다.</p>';
    setInterval(async () => {  // 실험이 처음 생기면 화면을 새로 엶
      try {
        if ((await fetch_json("/api/experiments")).length) {
          if (typeof run_ui !== "undefined" && !run_ui.switched) history.replaceState(null, "", location.pathname);  // 실행 탭에서 돌린 첫 실험 → 개요로 열림
          location.reload();
        }
      } catch (err) { /* 서버가 아직 안 떴음 */ }
    }, LIVE_MS);
    return;
  }
  const sel = document.getElementById("exp");
  const cmp = document.getElementById("compare_exp");
  try { state.exp_info = await fetch_json("/api/experiments/info"); } catch (err) { /* 없으면 이름만으로 */ }
  for (const e of exps) {
    sel.add(new Option(exp_label(e), e));
    cmp.add(new Option(exp_label(e), e));
  }
  cmp.value = default_compare(exps[0], exps);
  sel.onchange = async () => { await load_bundle(sel.value); auto_compare(); };
  cmp.onchange = () => { state.compare_manual = true; load_compare(cmp.value); };  // 직접 고르면 그 뒤로 자동으로 안 바꿈
  document.getElementById("round").oninput = ev => set_round(Number(ev.target.value));
  document.getElementById("pin_chip").onclick = clear_pin;
  document.addEventListener("keydown", ev => {
    if (ev.target.tagName === "SELECT" || ev.target.tagName === "INPUT" || state.tab === "run") return;  // 선택 상자·슬라이더는 자기 키 동작 유지, 실험 실행 탭은 라운드 키 안 씀
    if (ev.key === "Escape") { if (document.querySelector(".panel.zoomed")) toggle_zoom(null); else clear_pin(); }  // 크게 보기부터 닫음
    if (ev.key === "ArrowLeft") set_round(state.round - 1);
    if (ev.key === "ArrowRight") set_round(state.round + 1);
  });
  document.getElementById("live").onchange = () => { set_status(""); update_live_status(); };
  set_tab(start_tab);
  await load_compare(cmp.value);
  await load_bundle(sel.value);
  setInterval(poll, LIVE_MS);
}

window.addEventListener("DOMContentLoaded", init);  // 모든 패널 스크립트가 subscribe 한 뒤 시작
