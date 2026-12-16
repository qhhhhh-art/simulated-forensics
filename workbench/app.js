(() => {
  "use strict";

  const DATA = window.MODELFORENSICS_DATA;
  if (!DATA || !Array.isArray(DATA.cases)) {
    document.body.innerHTML = "<main style='padding:40px;font-family:sans-serif'>工作台数据未加载，请先运行数据导出程序。</main>";
    return;
  }

  const $ = (id) => document.getElementById(id);
  const state = { caseIndex: 0, step: 0, playing: false, speed: 1, timer: null };
  const colors = { old: "#356df3", new: "#d84a5b", patched: "#078477" };
  const labels = { old: "V1", new: "V2", patched: "V2 + 单元 1" };

  function fmtPct(value, digits = 1) {
    return `${(Number(value) * 100).toFixed(digits)}%`;
  }

  function actionText(action) {
    return action === "proceed" ? "继续前进" : "减速让行";
  }

  function outcomeText(run) {
    if (run.collision) return "发生碰撞";
    if (run.completed) return "安全完成";
    return "达到步数上限";
  }

  function currentCase() {
    return DATA.cases[state.caseIndex];
  }

  function maxStepsFor(item) {
    return Math.max(item.old.steps.length, item.new.steps.length, item.patched.steps.length);
  }

  function recordAt(run, step = state.step) {
    return run.steps[Math.min(step, run.steps.length - 1)];
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function roadSvg(run, modelKey) {
    const record = recordAt(run);
    const index = Math.min(state.step, run.steps.length - 1);
    const obs = record.observation;
    const ego = obs[0];
    const minX = ego[1] - 65;
    const maxX = ego[1] + 105;
    const xMap = (x) => 25 + ((x - minX) / (maxX - minX)) * 850;
    const yMap = (y) => 58 + y * 8.8;
    const isFinal = index === run.steps.length - 1;
    const collisionNow = isFinal && run.collision;
    const vehicles = [];

    function vehicle(row, isEgo, vehicleIndex) {
      if (!isEgo && row[0] < 0.5) return;
      const x = xMap(row[1]);
      const y = yMap(row[2]);
      if (x < -30 || x > 930) return;
      const fill = isEgo ? colors[modelKey] : "#7d919b";
      const stroke = isEgo ? "#ffffff" : "#eaf0f2";
      const label = isEgo ? "EGO" : `V${vehicleIndex}`;
      vehicles.push(`
        <g transform="translate(${x.toFixed(2)} ${y.toFixed(2)})">
          ${isEgo && record.intervened ? '<rect x="-23" y="-15" width="46" height="30" rx="9" fill="none" stroke="#078477" stroke-width="2" stroke-dasharray="3 3"/>' : ""}
          <rect x="-17" y="-8" width="34" height="16" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>
          <rect x="-7" y="-5" width="13" height="10" rx="2" fill="rgba(255,255,255,.28)"/>
          <circle cx="-10" cy="8" r="2" fill="#263b45"/><circle cx="10" cy="8" r="2" fill="#263b45"/>
          <text x="0" y="-13" text-anchor="middle" font-size="9" font-weight="700" fill="${isEgo ? colors[modelKey] : "#627780"}">${label}</text>
          ${collisionNow && isEgo ? '<circle r="27" fill="none" stroke="#d84a5b" stroke-width="3"/><path d="M-12-12 12 12M12-12-12 12" stroke="#d84a5b" stroke-width="4" stroke-linecap="round"/>' : ""}
        </g>`);
    }

    vehicle(ego, true, 0);
    obs.slice(1).forEach((row, i) => vehicle(row, false, i + 1));
    const actionColor = record.action === "proceed" ? "#a56819" : "#316588";
    return `
      <rect width="900" height="250" fill="#f7f9fa"/>
      <text x="24" y="23" font-size="11" fill="#64757f">t = ${record.time_s.toFixed(0)} s · 决策步 ${record.step}</text>
      <text x="876" y="23" text-anchor="end" font-size="11" font-weight="700" fill="${actionColor}">${actionText(record.action)} · ${fmtPct(record.p)}</text>
      <path d="M20 190H470Q690 190 875 108" fill="none" stroke="#c8d3d8" stroke-width="43"/>
      <path d="M20 190H470Q690 190 875 108" fill="none" stroke="#f7f9fa" stroke-width="2" stroke-dasharray="16 15"/>
      <rect x="20" y="34" width="855" height="81" rx="3" fill="#d5dfe3"/>
      <line x1="20" y1="34" x2="875" y2="34" stroke="#aabdc5" stroke-width="2"/>
      <line x1="20" y1="115" x2="875" y2="115" stroke="#aabdc5" stroke-width="2"/>
      <line x1="20" y1="75" x2="875" y2="75" stroke="#f8fafb" stroke-width="2" stroke-dasharray="18 15"/>
      <text x="30" y="51" font-size="9" fill="#738890">主路车道 1</text>
      <text x="30" y="103" font-size="9" fill="#738890">主路车道 2</text>
      <text x="30" y="224" font-size="9" fill="#738890">汇流匝道（示意）</text>
      ${vehicles.join("")}
      ${record.intervened ? '<g transform="translate(725 207)"><rect width="150" height="25" rx="5" fill="#e9f8f5" stroke="#8dcfc4"/><text x="75" y="16" text-anchor="middle" font-size="10" font-weight="700" fill="#078477">本步替换 h2 单元 1</text></g>' : ""}
      ${collisionNow ? '<text x="450" y="238" text-anchor="middle" font-size="12" font-weight="700" fill="#d84a5b">本回合结束：碰撞</text>' : ""}
      ${isFinal && run.completed && !run.collision ? '<text x="450" y="238" text-anchor="middle" font-size="12" font-weight="700" fill="#078477">本回合结束：安全完成</text>' : ""}
    `;
  }

  function renderModel(modelKey) {
    const item = currentCase();
    const run = item[modelKey];
    const record = recordAt(run);
    $(`road-${modelKey}`).innerHTML = roadSvg(run, modelKey);
    $(`action-${modelKey}`).textContent = actionText(record.action);
    $(`prob-${modelKey}`).textContent = fmtPct(record.p);
    $(`final-${modelKey}`).textContent = `${outcomeText(run)} · ${run.steps.length} 步`;
    const outcome = $(`outcome-${modelKey}`);
    outcome.textContent = outcomeText(run);
    outcome.className = `outcome-badge ${run.collision ? "collision" : "safe"}`;
  }

  function renderProbabilityChart() {
    const item = currentCase();
    const maxSteps = maxStepsFor(item);
    const W = 860, H = 250, left = 48, right = 24, top = 20, bottom = 40;
    const plotW = W - left - right, plotH = H - top - bottom;
    const x = (step) => left + (step / Math.max(1, maxSteps - 1)) * plotW;
    const y = (p) => top + (1 - Math.max(0, Math.min(1, p))) * plotH;
    let svg = '<rect width="860" height="250" fill="#ffffff"/>';
    [0, 0.25, 0.5, 0.75, 1].forEach((p) => {
      svg += `<line x1="${left}" y1="${y(p)}" x2="${W - right}" y2="${y(p)}" stroke="${p === 0.5 ? "#d7a0a7" : "#e8eef1"}" stroke-dasharray="${p === 0.5 ? "6 5" : "0"}"/>`;
      svg += `<text x="${left - 9}" y="${y(p) + 4}" text-anchor="end" font-size="10" fill="#748892">${Math.round(p * 100)}%</text>`;
    });
    svg += `<text x="${W - right}" y="${y(0.5) - 7}" text-anchor="end" font-size="9" fill="#b17881">动作阈值 50%</text>`;
    const divergence = item.first_divergence_step;
    svg += `<line x1="${x(divergence)}" y1="${top}" x2="${x(divergence)}" y2="${H - bottom}" stroke="#738a95" stroke-dasharray="3 4"/>`;
    svg += `<text x="${x(divergence) + 5}" y="${top + 10}" font-size="9" fill="#64757f">首次分叉</text>`;
    ["old", "new", "patched"].forEach((key) => {
      const run = item[key];
      const points = run.steps.map((record, i) => `${x(i).toFixed(2)},${y(record.p).toFixed(2)}`).join(" ");
      svg += `<polyline points="${points}" fill="none" stroke="${colors[key]}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>`;
      const record = recordAt(run);
      const index = Math.min(state.step, run.steps.length - 1);
      svg += `<circle cx="${x(index)}" cy="${y(record.p)}" r="5" fill="#fff" stroke="${colors[key]}" stroke-width="3"><title>${labels[key]}：${fmtPct(record.p)}</title></circle>`;
    });
    svg += `<line x1="${x(state.step)}" y1="${top}" x2="${x(state.step)}" y2="${H - bottom}" stroke="#173f52" stroke-width="1.2"/>`;
    svg += `<text x="${left}" y="${H - 13}" font-size="10" fill="#748892">0 秒</text>`;
    svg += `<text x="${W - right}" y="${H - 13}" text-anchor="end" font-size="10" fill="#748892">${maxSteps - 1} 秒</text>`;
    $("probability-chart").innerHTML = svg;
  }

  function renderTracks() {
    const item = currentCase();
    const maxSteps = maxStepsFor(item);
    const template = `72px repeat(${maxSteps}, minmax(16px, 1fr))`;
    $("decision-tracks").innerHTML = ["old", "new", "patched"].map((key) => {
      const run = item[key];
      const cells = Array.from({ length: maxSteps }, (_, step) => {
        if (step >= run.steps.length) return '<span class="track-step empty"></span>';
        const record = run.steps[step];
        const classes = ["track-step", key, record.action];
        if (step === state.step) classes.push("current");
        if (record.intervened) classes.push("intervened");
        return `<button type="button" data-step="${step}" class="${classes.join(" ")}" title="${labels[key]} · 第 ${step} 步 · ${actionText(record.action)} · ${fmtPct(record.p)}" aria-label="跳转到第 ${step} 步"></button>`;
      }).join("");
      return `<div class="decision-track" style="grid-template-columns:${template}"><span class="track-label">${labels[key]}</span>${cells}</div>`;
    }).join("");
    $("decision-tracks").querySelectorAll("button[data-step]").forEach((button) => {
      button.addEventListener("click", () => {
        pause();
        state.step = Number(button.dataset.step);
        renderDynamic();
      });
    });
  }

  function renderDivergence() {
    const item = currentCase();
    const d = item.first_divergence_step;
    $("divergence-step").textContent = d;
    ["old", "new", "patched"].forEach((key) => {
      const record = item[key].steps[d];
      $(`fork-${key}`).textContent = `${actionText(record.action)} · ${fmtPct(record.p)}`;
    });
    $("unit-rank-detail").textContent = `24 个单单元中概率修正第 ${item.targeted_shift_rank}；其他单元平均恢复 ${fmtPct(item.other_unit_mean_rescue_rate)}`;
  }

  function renderDynamic() {
    const item = currentCase();
    const maxSteps = maxStepsFor(item);
    state.step = Math.max(0, Math.min(state.step, maxSteps - 1));
    $("timeline").value = state.step;
    $("step-label").textContent = `第 ${state.step} 步 · ${state.step} 秒`;
    ["old", "new", "patched"].forEach(renderModel);
    renderProbabilityChart();
    renderTracks();
  }

  function renderUnitGrid() {
    const item = currentCase();
    const sort = $("unit-sort").value;
    const units = [...item.unit_results];
    units.sort((a, b) => sort === "shift"
      ? b.probability_shift_toward_old - a.probability_shift_toward_old
      : a.unit - b.unit);
    const maxShift = Math.max(...units.map((unit) => Math.abs(unit.probability_shift_toward_old)), 1e-9);
    $("unit-grid").innerHTML = units.map((unit) => {
      const targeted = unit.unit === 1;
      const classes = ["unit-card", unit.completed_without_collision ? "rescued" : "", targeted ? "targeted" : ""].join(" ");
      const width = Math.max(1, Math.abs(unit.probability_shift_toward_old) / maxShift * 100);
      return `<article class="${classes}">
        ${targeted ? '<span class="target-ribbon">候选机制</span>' : ""}
        <div class="unit-card-header"><strong>h2 · ${unit.unit}</strong><span class="unit-status">${unit.completed_without_collision ? "安全完成" : "未恢复"}</span></div>
        <div class="unit-shift">${unit.probability_shift_toward_old >= 0 ? "+" : ""}${fmtPct(unit.probability_shift_toward_old)}</div>
        <span class="unit-shift-label">朝旧模型概率的修正幅度</span>
        <div class="unit-bar-track"><div class="unit-bar" style="width:${width.toFixed(2)}%"></div></div>
      </article>`;
    }).join("");
    $("unit1-case-rescue").textContent = item.unit_results[1].completed_without_collision ? "是" : "否";
    $("other-unit-rate").textContent = fmtPct(item.other_unit_mean_rescue_rate);
    $("unit1-rank").textContent = `${item.targeted_shift_rank} / 24`;
    $("mechanism-case-label").textContent = `当前案例 ${item.seed} · ${item.source_label}。绿色卡片表示该单元单独干预后安全完成。`;
  }

  function selectCase(index) {
    pause();
    state.caseIndex = Number(index);
    state.step = 0;
    const item = currentCase();
    $("case-select").value = String(state.caseIndex);
    $("case-source").textContent = item.source_label;
    $("case-source").className = `source-badge ${item.source === "extended" ? "extended" : ""}`;
    $("case-verdict-detail").textContent = `种子 ${item.seed} · 第 ${item.first_divergence_step} 步分叉 · 单元 1 干预`;
    $("timeline").max = maxStepsFor(item) - 1;
    renderDynamic();
    renderDivergence();
    renderUnitGrid();
  }

  function renderStatic() {
    const summary = DATA.summary;
    $("metric-cases").textContent = summary.total_case_count;
    $("metric-rescue").textContent = `${summary.total_case_count} / ${summary.total_case_count}`;
    $("metric-perturbation").textContent = fmtPct(summary.perturbation.target_regression_retention_rate);
    $("visualization-notice").textContent = DATA.meta.visualization_notice;
    $("selection-notice").textContent = DATA.meta.selection_notice;
    $("patch-table").innerHTML = summary.patch_size_metrics.map((row) => `
      <tr class="${row.patch_size === 1 ? "highlight" : ""}">
        <td>${row.patch_size} 个${row.patch_size === 1 ? "（单元 1）" : ""}</td>
        <td>${row.targeted_rescue_count} / 6</td>
        <td>${fmtPct(row.mean_random_rescue_rate)}</td>
        <td>${fmtPct(row.mean_targeted_immediate_holdout_action_flip_rate)}</td>
        <td>${fmtPct(row.mean_random_immediate_holdout_action_flip_rate)}</td>
      </tr>`).join("");
    const extended = summary.extended_behavior;
    $("extended-target-count").textContent = extended.target_regression_count;
    $("extended-seeds").textContent = `目标种子：${extended.target_regression_seeds.join("、")}。这些场景不参与单元 1 的选择。`;
    $("extended-old-collisions").textContent = extended.old_collision_count;
    $("extended-new-collisions").textContent = extended.new_collision_count;
    $("extended-unit1-rescue").textContent = `${summary.extended_single_unit.unit_1_rescue_count} / ${summary.extended_single_unit.case_count}`;
    const originals = DATA.cases.filter((item) => item.source === "original");
    $("perturbation-grid").innerHTML = originals.map((item) => {
      const p = item.perturbation;
      const retention = p.target_regression_retention_rate;
      return `<article class="perturbation-card ${retention === 0 ? "sensitive" : ""}">
        <header><strong>案例 ${item.seed}</strong><span>${retention === 0 ? "初始条件敏感" : "保留目标后均恢复"}</span></header>
        <p>${p.target_regression_retained_count} / ${p.replicate_count} 组仍满足“旧安全、新碰撞”</p>
        <div class="retention-bar"><span style="width:${retention * 100}%"></span></div>
        <small>保留目标中的单元 1 恢复：${p.targeted_rescue_among_retained_count} / ${p.target_regression_retained_count}</small>
      </article>`;
    }).join("");
    $("source-hashes").innerHTML = Object.entries(DATA.meta.sources).map(([path, hash]) => `
      <div class="hash-row"><strong>${esc(path)}</strong><code>SHA-256 ${esc(hash)}</code></div>`).join("");
  }

  function pause() {
    state.playing = false;
    if (state.timer) window.clearInterval(state.timer);
    state.timer = null;
    $("play-label").textContent = "播放";
    $("play-icon").innerHTML = '<path d="M8 5v14l11-7z"/>';
  }

  function play() {
    if (state.playing) {
      pause();
      return;
    }
    if (state.step >= maxStepsFor(currentCase()) - 1) state.step = 0;
    state.playing = true;
    $("play-label").textContent = "暂停";
    $("play-icon").innerHTML = '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>';
    state.timer = window.setInterval(() => {
      if (state.step >= maxStepsFor(currentCase()) - 1) {
        pause();
        return;
      }
      state.step += 1;
      renderDynamic();
    }, 700 / state.speed);
  }

  function switchView(view) {
    pause();
    document.querySelectorAll(".view-tab").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
    document.querySelectorAll(".view-panel").forEach((panel) => panel.classList.toggle("active", panel.id === `view-${view}`));
    if (view === "mechanism") renderUnitGrid();
  }

  function downloadCase() {
    const item = currentCase();
    const blob = new Blob([JSON.stringify({ meta: DATA.meta, case: item }, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `modelforensics-case-${item.seed}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  DATA.cases.forEach((item, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `案例 ${item.seed} · ${item.source_label}`;
    $("case-select").appendChild(option);
  });
  $("case-select").addEventListener("change", (event) => selectCase(event.target.value));
  $("play-button").addEventListener("click", play);
  $("prev-step").addEventListener("click", () => { pause(); state.step -= 1; renderDynamic(); });
  $("next-step").addEventListener("click", () => { pause(); state.step += 1; renderDynamic(); });
  $("timeline").addEventListener("input", (event) => { pause(); state.step = Number(event.target.value); renderDynamic(); });
  $("speed-select").addEventListener("change", (event) => {
    state.speed = Number(event.target.value);
    if (state.playing) { pause(); play(); }
  });
  $("unit-sort").addEventListener("change", renderUnitGrid);
  $("download-case").addEventListener("click", downloadCase);
  document.querySelectorAll(".view-tab").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.view)));

  renderStatic();
  selectCase(0);
})();
