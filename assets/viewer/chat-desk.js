const get = (id) => document.getElementById(id);
const dialog = get("chat-desk");
const login = get("chat-login");
const tokenInput = get("chat-token");
const message = get("chat-message");
const app = get("chat-app");
const channelsBox = get("chat-channels");
const stream = get("chat-stream");
const title = get("chat-channel-title");
const summary = get("chat-channel-summary");
const roundBox = get("chat-rounds");
const membersBox = get("chat-members");
const refreshButton = get("chat-refresh");
const phaseNames = {
  recon_intake: "侦察收单",
  recon_frozen: "侦察冻结",
  orders_intake: "命令收单",
  orders_frozen: "命令冻结",
  signed: "已签署",
  published: "已发布",
};
const stageNames = { recon: "侦察前研判", orders: "正式命令研判" };
const regionNames = { hq: "总部", fulda: "富尔达", northag: "北德", south: "南德" };
const statusNames = {
  pending: "待研判",
  in_progress: "正在研判",
  completed: "已完成",
  timed_out: "已超时",
  paused: "已暂停",
};
let session;
let selectedChannel = "blue";
let current = { channels: [], messages: [], rounds: [], status: null };
let timer;

function setMessage(text, error = false) {
  message.textContent = text;
  message.toggleAttribute("data-error", error);
}

function clearSession() {
  clearInterval(timer);
  timer = undefined;
  session?.abort.abort();
  session = undefined;
  current = { channels: [], messages: [], rounds: [], status: null };
  channelsBox.replaceChildren();
  stream.replaceChildren();
  roundBox.replaceChildren();
  membersBox.replaceChildren();
  title.textContent = "席间通信";
  summary.textContent = "";
  app.hidden = true;
  login.hidden = false;
  login.reset();
  refreshButton.hidden = true;
  get("chat-session").textContent = "主持人只读旁观";
}

async function call(method, input = {}) {
  if (!session) throw Error("未连接");
  const res = await fetch("/api/runtime/call", {
    method: "POST",
    signal: session.abort.signal,
    cache: "no-store",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${session.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ method, input }),
  });
  const packet = await res.json();
  if (!res.ok || !packet.ok) {
    const error = Error(packet.message || "请检查当前连接和权限");
    error.code = packet.errorCode;
    error.unauthorized = [401, 403].includes(res.status);
    throw error;
  }
  return packet.result;
}

function labelForSeat(seat) {
  const channel = current.channels.find((item) => item.channelId === seat.split(":")[0]);
  const member = channel?.members.find((item) => item.seat === seat);
  const region = regionNames[seat.split(":")[1]] ?? seat.split(":")[1];
  return member?.displayName ? `${region} · ${member.displayName}` : region;
}

function renderChannels() {
  channelsBox.replaceChildren();
  const heading = document.createElement("h4");
  heading.textContent = "阵营频道";
  channelsBox.append(heading);
  for (const channel of current.channels) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chat-channel";
    button.setAttribute("aria-pressed", String(channel.channelId === selectedChannel));
    const name = document.createElement("b");
    name.textContent = channel.title;
    const meta = document.createElement("small");
    const online = channel.members.filter((item) => item.reachable).length;
    meta.textContent = `${online}/${channel.members.length} 席在任 · ${channel.readOnly ? "只读" : "可发言"} · 最新 #${channel.latestSequence}`;
    button.append(name, meta);
    button.onclick = () => {
      if (selectedChannel === channel.channelId) return;
      selectedChannel = channel.channelId;
      current.rounds = [];
      render();
      void load();
    };
    channelsBox.append(button);
  }
  const note = document.createElement("p");
  note.className = "chat-note";
  note.textContent = "主持人只读旁观，不会出现在 Agent 席位列表中。";
  channelsBox.append(note);
}

function renderRoundsAndMessages() {
  stream.replaceChildren();
  roundBox.replaceChildren();
  const rounds = current.rounds.filter((round) => round.messages.length > 0 || round.latestSequence > 0);
  if (!rounds.length) {
    const empty = document.createElement("p");
    empty.className = "chat-empty";
    empty.textContent = "该频道暂无群聊消息。Agent 完成收单与研判时会在此显示讨论。";
    stream.append(empty);
    return;
  }
  for (const round of rounds) {
    const tool = document.createElement("button");
    tool.type = "button";
    tool.textContent = `H+${round.openingHour} · ${phaseNames[round.phase] ?? round.phase ?? "历史回合"}`;
    tool.onclick = () => {
      const target = stream.querySelector(`[data-round="${round.openingHour}"]`);
      target?.scrollIntoView({ block: "start" });
    };
    roundBox.append(tool);

    const section = document.createElement("section");
    section.className = "chat-round";
    section.dataset.round = String(round.openingHour);
    const divider = document.createElement("div");
    divider.className = "chat-divider";
    divider.textContent = `──── H+${round.openingHour} · ${phaseNames[round.phase] ?? round.phase ?? "历史回合"} ────`;
    section.append(divider);
    let lastStageKey = "";
    for (const item of round.messages) {
      const stageKey = `${item.openingHour}:${item.phase}:${item.stage}`;
      if (stageKey !== lastStageKey) {
        const stageDivider = document.createElement("div");
        stageDivider.className = "chat-stage";
        stageDivider.textContent = `H+${item.openingHour} · ${phaseNames[item.phase] ?? item.phase} · ${stageNames[item.stage] ?? item.stage}`;
        section.append(stageDivider);
        lastStageKey = stageKey;
      }
      const card = document.createElement("article");
      card.className = "chat-message";
      card.dataset.seat = item.fromSeat;
      card.dataset.side = item.channelId;
      const head = document.createElement("header");
      const sender = document.createElement("b");
      sender.textContent = labelForSeat(item.fromSeat);
      const seat = document.createElement("span");
      seat.textContent = item.fromSeat;
      const meta = document.createElement("time");
      meta.dateTime = item.createdAt;
      meta.textContent = `#${item.sequence} · ${item.createdAt.slice(11, 19)}`;
      head.append(sender, seat, meta);
      card.append(head);
      if (item.replyTo) {
        const quote = document.createElement("p");
        quote.className = "chat-quote";
        const target = round.messages.find((candidate) => candidate.messageId === item.replyTo);
        quote.textContent = target
          ? `引用 ${labelForSeat(target.fromSeat)}：${target.text.slice(0, 120)}`
          : `引用消息 ${item.replyTo}`;
        card.append(quote);
      }
      const body = document.createElement("p");
      body.className = "chat-text";
      body.textContent = item.text;
      card.append(body);
      if (item.mentions?.length) {
        const mentions = document.createElement("small");
        mentions.className = "chat-mentions";
        mentions.textContent = `@ ${item.mentions.map((value) => labelForSeat(value)).join("、")}`;
        card.append(mentions);
      }
      section.append(card);
    }
    stream.append(section);
  }
}

function renderMembers() {
  membersBox.replaceChildren();
  const channel = current.channels.find((item) => item.channelId === selectedChannel);
  const heading = document.createElement("h4");
  heading.textContent = "席位状态";
  membersBox.append(heading);
  if (!channel) return;
  const statusBySeat = new Map(
    (current.status?.seats ?? []).map((item) => [item.seat, item]),
  );
  for (const member of channel.members) {
    const row = document.createElement("div");
    row.className = "chat-member";
    const who = document.createElement("span");
    who.textContent = `${regionNames[member.region] ?? member.region} ${member.displayName ?? member.seat}`;
    const state = document.createElement("small");
    const activity = statusBySeat.get(member.seat);
    const kind = member.kind === "agent" ? "Agent" : member.kind === "human" ? "真人" : "未任命";
    const progress = activity
      ? statusNames[activity.recordStatus] ?? activity.recordStatus ?? "待研判"
      : member.reachable ? "在任" : "无在任 DM";
    state.textContent = `${kind} · ${progress}${member.reachable ? "" : " · 不可达"}`;
    row.append(who, state);
    membersBox.append(row);
  }
}

function render() {
  const channel = current.channels.find((item) => item.channelId === selectedChannel);
  if (!channel && current.channels.length) {
    selectedChannel = current.channels[0].channelId;
  }
  const active = current.channels.find((item) => item.channelId === selectedChannel);
  renderChannels();
  if (active) {
    title.textContent = active.title;
    const stage = current.status?.stage ? ` · ${stageNames[current.status.stage]}` : "";
    const phase = current.status?.phase ? ` · ${phaseNames[current.status.phase] ?? current.status.phase}` : "";
    summary.textContent = `H+${current.status?.openingHour ?? "?"}${phase}${stage}${active.readOnly ? " · 只读" : ""}`;
  }
  renderRoundsAndMessages();
  renderMembers();
}

async function load() {
  if (!session) return;
  const client = session;
  const request = Symbol();
  client.request = request;
  try {
    const [channelResult, history, status] = await Promise.all([
      call("chat_channels", {}),
      call("chat_history", { channelId: selectedChannel }),
      call("activity_status", {}),
    ]);
    if (session !== client || client.request !== request) return;
    current.channels = channelResult.channels;
    if (!current.channels.some((item) => item.channelId === selectedChannel) && current.channels[0]) {
      selectedChannel = current.channels[0].channelId;
    }
    current.rounds = history.rounds ?? [];
    current.status = status;
    render();
    setMessage(`已刷新 · ${new Date().toLocaleTimeString()}`);
  } catch (error) {
    if (session !== client || client.request !== request) return;
    if (error.unauthorized) {
      clearSession();
      setMessage("连接失效，请重新输入主持人凭据。", true);
      return;
    }
    setMessage(error.code ? `${error.message} (${error.code})` : "刷新失败，请稍后重试。", true);
  } finally {
    if (client.request === request) client.request = undefined;
  }
}

login.onsubmit = (event) => {
  event.preventDefault();
  const token = tokenInput.value.trim();
  if (!token) return;
  clearSession();
  session = { token, abort: new AbortController() };
  app.hidden = false;
  login.hidden = true;
  refreshButton.hidden = false;
  setMessage("正在读取席间通信…");
  void sessionReady();
};

async function sessionReady() {
  const client = session;
  try {
    const result = await call("chat_channels", {});
    if (session !== client) return;
    if (result.role !== 'host') throw Object.assign(Error('请使用主持人凭据'), { code: 'PERMISSION_DENIED' });
    current.channels = result.channels;
    selectedChannel = result.channels[0]?.channelId ?? selectedChannel;
    await load();
    if (session !== client || !dialog.open) return;
    timer = setInterval(() => {
      if (!dialog.open || document.hidden || client.request) return;
      void load();
    }, 2000);
  } catch (error) {
    if (session !== client) return;
    clearSession();
    setMessage(error.code ? `${error.message} (${error.code})` : "连接失败，请检查主持人凭据。", true);
  }
}

refreshButton.onclick = () => void load();
get("chat-toggle").onclick = () => {
  clearSession();
  setMessage("");
  dialog.showModal();
  tokenInput.focus();
};
get("chat-close").onclick = () => dialog.close();
dialog.addEventListener("close", () => {
  clearSession();
  setMessage("");
});
dialog.addEventListener("cancel", () => clearSession());
window.addEventListener("pagehide", clearSession);
