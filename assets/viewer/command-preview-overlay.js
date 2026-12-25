import { drawRecon } from './recon-preview.js';
const sideColor = { red: "#e0715e", blue: "#6fb3e0" };

function clearDataset(canvas) {
  for (const key of [
    "preview",
    "previewIntent",
    "previewVersion",
    "previewOnly",
    "previewStatus",
    'previewTargets', 'previewScope', 'previewRecon',
    "previewMoves",
    "previewAirTasks",
    "previewContacts",
    "previewWarnings",
    "previewErrors",
  ]) {
    delete canvas.dataset[key];
  }
}

function arrow(c, ax, ay, bx, by) {
  const angle = Math.atan2(by - ay, bx - ax);
  const size = 7;
  c.beginPath();
  c.moveTo(bx, by);
  c.lineTo(bx - size * Math.cos(angle - 0.45), by - size * Math.sin(angle - 0.45));
  c.lineTo(bx - size * Math.cos(angle + 0.45), by - size * Math.sin(angle + 0.45));
  c.closePath();
  c.fill();
}

/** 在地图上绘制服务返回的未发布预演投影；只读展示，不修改任何数据。 */
export function drawPreviewOverlay(c, preview, screen, scale, w, h, canvas) {
  clearDataset(canvas);
  if (!preview) {
    canvas.dataset.preview = "none";
    return;
  }
  const errors = Array.isArray(preview.errors) ? preview.errors : [];
  const warnings = Array.isArray(preview.warnings) ? preview.warnings : [];
  const positions = Array.isArray(preview.unitPositions) ? preview.unitPositions : [];
  const airTasks = Array.isArray(preview.airTasks) ? preview.airTasks : [];
  const contacts = Array.isArray(preview.contactAreas) ? preview.contactAreas : [];
  const status = String(preview.status ?? (errors.length ? "invalid" : "pending_ruling"));
  const datasetStatus = status === "invalid" || status === "error" ? "error" : status;
  canvas.dataset.preview = datasetStatus;
  canvas.dataset.previewOnly = "true";
  canvas.dataset.previewScope = preview.scope ?? 'single';
  canvas.dataset.previewTargets = String(positions.filter(p => p.target).length);
  canvas.dataset.previewStatus = status;
  canvas.dataset.previewMoves = String(positions.filter((item) => item.moved).length);
  canvas.dataset.previewAirTasks = String(airTasks.length);
  canvas.dataset.previewContacts = String(contacts.length);
  canvas.dataset.previewWarnings = String(warnings.length);
  canvas.dataset.previewErrors = String(errors.length);
  if (preview.intentId) canvas.dataset.previewIntent = String(preview.intentId);
  if (preview.intentVersion !== undefined) {
    canvas.dataset.previewVersion = String(preview.intentVersion);
  }

  c.save();
  if (preview.reconAreas) {
    canvas.dataset.previewRecon = String(preview.reconAreas.length);
    drawRecon(c, preview.reconAreas, screen);
  }
  // 接触区域：以阈值距离换算屏幕半径的虚线圆。
  for (const area of contacts) {
    if (!area?.site) continue;
    const [cx, cy] = screen(area.site);
    const [nx, ny] = screen({
      lon: area.site.lon,
      lat: area.site.lat + Math.max(0.01, (area.thresholdKm ?? 30) / 111),
    });
    const radius = Math.max(8, Math.hypot(nx - cx, ny - cy));
    c.beginPath();
    c.arc(cx, cy, radius, 0, Math.PI * 2);
    c.fillStyle = "#f0b24a22";
    c.fill();
    c.strokeStyle = "#f2c15c";
    c.lineWidth = 1.8;
    c.setLineDash([6, 4]);
    c.stroke();
    c.setLineDash([]);
    c.font = "bold 11px sans-serif";
    c.fillStyle = "#ffe6a6";
    c.fillText("接触候选", cx + radius + 4, cy);
  }
  // 航空任务：基地菱形与任务标签。
  for (const task of airTasks) {
    if (!task?.baseLocation) continue;
    const [x, y] = screen(task.baseLocation);
    c.beginPath();
    c.moveTo(x, y - 7);
    c.lineTo(x + 7, y);
    c.lineTo(x, y + 7);
    c.lineTo(x - 7, y);
    c.closePath();
    c.fillStyle = "#7ad0c4";
    c.fill();
    c.strokeStyle = "#12252c";
    c.lineWidth = 1.4;
    c.stroke();
    c.font = "bold 10px sans-serif";
    c.fillStyle = "#d9fff7";
    c.fillText(`${task.mission} ${task.sorties}`, x + 9, y - 8);
  }
  // 单位前后位置：轨迹与终点标记。
  for (const item of positions) {
    if (!item?.before || !item?.after) continue;
    const [ax, ay] = screen(item.before);
    const [bx, by] = screen(item.after);
    const color = sideColor[item.side] ?? "#f3d07a";
    if (item.target) {
      const [tx, ty] = screen(item.target);
      c.beginPath();
      c.moveTo(bx, by);
      const remaining = item.plannedRoute?.slice(Math.max(1, (item.route?.length ?? 1) - 1)) ?? [];
      if (item.remainingKm !== 0) for (const point of remaining) c.lineTo(...screen(point));
      c.lineTo(tx, ty);
      c.setLineDash([5, 5]);
      c.strokeStyle = '#ffdc85';
      c.lineWidth = 2;
      c.stroke();
      c.setLineDash([]);
      c.beginPath();
      c.arc(tx, ty, 11, 0, 2 * Math.PI);
      c.stroke();
    }
    if (item.moved) {
      c.beginPath();
      c.moveTo(ax, ay);
      for (const point of item.route?.slice?.(1, -1) ?? []) {
        const [rx, ry] = screen(point);
        c.lineTo(rx, ry);
      }
      c.lineTo(bx, by);
      c.strokeStyle = "#1c2b30";
      c.lineWidth = 5;
      c.stroke();
      c.strokeStyle = "#ffd166";
      c.lineWidth = 2.4;
      c.stroke();
      c.fillStyle = '#ffd166';
      const last = item.route?.at(-2);
      const [px, py] = last ? screen(last) : [ax, ay];
      arrow(c, px, py, bx, by);
      c.beginPath();
      c.arc(ax, ay, 4, 0, Math.PI * 2);
      c.fillStyle = "#1c2b30";
      c.fill();
      c.strokeStyle = color;
      c.lineWidth = 1.5;
      c.stroke();
    }
    if (!item.moved && item.status !== 'pending_ruling') continue;
    c.save();
    c.globalAlpha = .72;
    c.beginPath();
    c.rect(bx - 9, by - 6, 18, 12);
    c.fillStyle = item.status === "pending_ruling" ? "#b58a4a" : color;
    c.fill();
    c.strokeStyle = "#102029";
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();
    c.font = "bold 10px sans-serif";
    c.fillStyle = "#fff4cf";
    c.fillText(item.status === "pending_ruling" ? "?" : item.unitId, bx + 9, by - 9);
  }
  // 警告标记：关联单位优先，否则左上角横幅。
  const warningByUnit = new Map();
  for (const warning of warnings) {
    if (!warning?.unitId) continue;
    warningByUnit.set(warning.unitId, (warningByUnit.get(warning.unitId) ?? 0) + 1);
  }
  for (const item of positions) {
    const count = warningByUnit.get(item.unitId) ?? 0;
    if (!count) continue;
    const [bx, by] = screen(item.after);
    c.beginPath();
    c.arc(bx - 12, by - 12, 7, 0, Math.PI * 2);
    c.fillStyle = "#d9892c";
    c.fill();
    c.fillStyle = "#1b1308";
    c.font = "bold 12px sans-serif";
    c.fillText("!", bx - 14.5, by - 8);
  }
  c.font = "bold 12px sans-serif";
  c.fillStyle = '#182627dc';
  c.fillRect(10, 8, 180, 24);
  c.fillStyle = '#ffdf98';
  c.fillText(`未发布预演  /  ${{seat:'本席',side:'本方',campaign:'全局'}[preview.scope] ?? '单条'} · H+${preview.targetHour}`, 18, 24);
  let bannerY = 48;
  if (warnings.length > 0) {
    c.fillStyle = "#f2c15c";
    c.fillText(`未发布预演 · 警告 ${warnings.length}`, 12, bannerY);
    bannerY += 16;
  }
  if (errors.length > 0) {
    c.fillStyle = "#ff9d8a";
    c.fillText(`预演错误 ${errors.length}：${errors[0]?.code ?? "PREVIEW_ERROR"}`, 12, bannerY);
    bannerY += 16;
  }
  if (status === "pending_ruling" || status === "needs_clarification") {
    c.fillStyle = "#ffd58a";
    c.fillText(
      status === "pending_ruling" ? "复杂行动待裁判 · 未发布预演" : "未决问题待澄清 · 未发布预演",
      12,
      bannerY,
    );
  }
  c.restore();
  void scale;
  void h;
}
