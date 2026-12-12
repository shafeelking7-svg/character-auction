const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (n) => Number(n).toLocaleString("en-IN");

// Each tab keeps its own seat; the last seat is also remembered for reopening the browser.
function store(value) {
  try {
    if (value === undefined) return JSON.parse(sessionStorage.seat || localStorage.seat || "null");
    if (value === null) { sessionStorage.removeItem("seat"); localStorage.removeItem("seat"); }
    else sessionStorage.seat = localStorage.seat = JSON.stringify(value);
  } catch { return null; }
}

let seat = store();
let data = null;
let deadline = 0;
let timer = null;
let sequence = 0;
let shown = 0;
let toastTimer;

function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3500);
}

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "x-token": seat ? seat.token : "" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(json.error || "Server error, try again"), { status: response.status });
  return json;
}

async function act(action, body, button) {
  if (button) button.disabled = true;
  try {
    await api(`/api/rooms/${seat.code}/${action}`, body);
  } catch (error) {
    toast(error.status ? error.message : "No connection. Check your internet.");
  }
  if (button) button.disabled = false;
  await refresh();
}

async function refresh() {
  if (!seat) return;
  const mine = ++sequence;
  const sentAt = Date.now();
  const code = seat.code;
  try {
    const next = await api(`/api/rooms/${code}/state`);
    if (!seat || seat.code !== code || mine < shown) return; // ignore late, older answers
    shown = mine;
    data = next;
    deadline = (sentAt + Date.now()) / 2 + (data.room.remaining_ms || 0);
    render();
  } catch (error) {
    if (error.status === 401 || error.status === 404) leave(error.message);
    else toast("Reconnecting…");
  }
}

async function loop() {
  await refresh();
  clearTimeout(timer);
  if (seat) timer = setTimeout(loop, data?.room.status === "completed" ? 5000 : 700);
}

function leave(message) {
  seat = data = null;
  store(null);
  clearTimeout(timer);
  $("home").hidden = false;
  $("game").hidden = $("roomChip").hidden = true;
  if (message) toast(message);
}

function enter(newSeat) {
  seat = newSeat;
  store(seat);
  data = null;
  $("home").hidden = true;
  loop();
}

// Only touch the page when something changed, so taps and typing are not interrupted.
function put(id, html) {
  const element = $(id);
  if (element._html !== html) element.innerHTML = element._html = html;
}

const nameOf = (id) => esc(data.players.find((p) => p.id === id)?.name ?? "?");

function render() {
  const { room, players, characters, me } = data;
  const self = players.find((p) => p.id === me);
  const isHost = room.host_id === me;
  const lobby = room.status === "lobby";
  $("game").hidden = $("roomChip").hidden = false;
  $("roomChip").textContent = `${room.code} ⧉`;
  $("charForm").hidden = !(lobby && isHost);
  $("bidBox").hidden = room.status !== "auction" || room.phase !== "bidding";

  put("players", players.map((p) => {
    const status = lobby ? (p.ready ? '<b class="good">Ready</b>' : "Not ready")
      : p.finished ? '<b class="good">Finished</b>' : p.balance === 0 ? "Out of points" : "Playing";
    const won = characters.filter((c) => c.winner_id === p.id);
    return `<div class="row"><div>
      <b>${esc(p.name)}</b>${p.id === me ? " (you)" : ""}${p.id === room.host_id ? ' <span class="tag">Host</span>' : ""}
      <div><small>${status} · ${p.online ? "online" : '<span class="bad">offline</span>'}</small></div>
      <div class="collection">${won.map((c) => `<span class="tag">${esc(c.name)} · ${fmt(c.power)}</span>`).join("")}</div>
    </div><div style="text-align:right"><b>${fmt(p.balance)}</b><br><small>of ${fmt(p.initial_points)}</small>
    ${lobby && isHost && p.id !== me ? `<br><button data-remove-player="${p.id}">Remove</button>` : ""}</div></div>`;
  }).join(""));

  put("characters", characters.map((c, i) => {
    const state = c.status === "sold" ? `${nameOf(c.winner_id)} · ${fmt(c.sold_price)}`
      : c.status === "unsold" ? "Unsold" : room.status === "auction" && i === room.lot ? "Now bidding" : "Waiting";
    return `<div class="row"><div><b>${esc(c.name)}</b><br><small>Power ${fmt(c.power)} · starts at ${fmt(c.start_price)}</small></div>
      ${lobby ? (isHost ? `<button data-remove-character="${c.id}" aria-label="Remove ${esc(c.name)}">✕</button>` : "") : `<small>${state}</small>`}</div>`;
  }).join("") || '<p class="muted">No characters yet. The host adds them here.</p>');

  if (lobby) renderLobby(self, isHost);
  else if (room.status === "auction") renderAuction(self);
  else renderResults();
}

function renderLobby(self, isHost) {
  const { players, characters, room } = data;
  const waiting = players.length < 2 ? "Waiting for at least one more player."
    : !players.every((p) => p.ready) ? "Waiting for everyone to be ready."
    : !characters.length ? "Waiting for the host to add characters."
    : isHost ? "Everyone is ready. Start when all your friends are in." : "Waiting for the host to start.";
  put("stage", `<h2>Lobby · room ${room.code}</h2>
    <p class="muted">Share the code or <button data-invite>Copy invite link</button></p><p>${waiting}</p>
    <div class="quick" style="grid-template-columns:1fr 1fr">
      <button data-ready="${!self.ready}" class="${self.ready ? "" : "primary"}">${self.ready ? "Not ready" : "I'm ready"}</button>
      ${isHost ? `<button data-start class="primary" ${players.length >= 2 && players.every((p) => p.ready) && characters.length ? "" : "disabled"}>Start auction</button>`
        : "<button data-leave>Leave room</button>"}
    </div>`);
}

function renderAuction(self) {
  const { room, characters, bids } = data;
  const character = characters[room.lot];
  const selling = room.phase === "bidding";
  const outcome = character.status === "sold"
    ? `Sold to ${nameOf(character.winner_id)} for ${fmt(character.sold_price)}` : "Unsold: nobody bid";
  put("stage", `<div class="lot"><small>Character ${room.lot + 1} of ${characters.length}</small>
    <div class="name">${esc(character.name)}</div><div>Power ${fmt(character.power)}</div>
    ${selling ? `<div class="bid">${room.current_bid === null ? `Start ${fmt(character.start_price)}` : fmt(room.current_bid)}</div>
      <div>${room.current_bidder === null ? "No bids yet" : `Highest: <b>${nameOf(room.current_bidder)}</b>`}</div>`
      : `<div class="bid">${outcome}</div>`}
    <div class="timer" id="seconds"></div><small>${selling ? "seconds left" : "until the next character"}</small>
    ${selling ? '<div class="bar"><i id="bar"></i></div>' : ""}
    <div>${bids.map((b) => `<small>${nameOf(b.player_id)}: ${fmt(b.amount)}</small>`).join(" · ")}</div></div>`);
  tick();

  const minimum = room.current_bid === null ? character.start_price : room.current_bid + 1;
  const leading = room.current_bidder === self.id;
  document.querySelectorAll("[data-add]").forEach((button) => {
    const amount = minimum + Number(button.dataset.add);
    button.dataset.amount = amount;
    button.textContent = leading && button.dataset.add === "0" ? "You're highest" : `Bid ${fmt(amount)}`;
    button.disabled = leading || amount > self.balance;
  });
  $("bidForm").querySelector("button").disabled = leading || minimum > self.balance;
}

function tick() {
  const seconds = $("seconds");
  if (!seconds || data?.room.status !== "auction") return;
  const left = Math.max(0, deadline - Date.now());
  seconds.textContent = Math.ceil(left / 1000);
  seconds.classList.toggle("bad", left < 5000);
  if ($("bar")) $("bar").style.width = `${Math.min(100, left / 200)}%`;
}
setInterval(tick, 100);

function renderResults() {
  const { results } = data;
  const winners = results.filter((r) => r.rank === 1);
  put("stage", `<h2>Final results</h2>
    <p><b class="good">${winners.map((w) => nameOf(w.player_id)).join(" and ")} ${winners.length > 1 ? "share first place" : "wins"}</b>
    with ${fmt(winners[0].total_power)} total power.</p>
    ${results.map((r) => `<div class="row ${r.rank === 1 ? "winner" : ""}"><div><b>#${r.rank} ${nameOf(r.player_id)}</b><br>
      <small>${r.characters_won} ${r.characters_won === 1 ? "character" : "characters"} · spent ${fmt(r.spent)} · left ${fmt(r.remaining)}</small></div>
      <b>${fmt(r.total_power)}</b></div>`).join("")}
    <button data-leave class="primary">Back to home</button>`);
}

$("enterForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const action = event.submitter?.name || "join";
  const code = $("code").value.trim().toUpperCase();
  if (action === "join" && !/^[A-Z0-9]{5}$/.test(code)) return toast("Enter the 5-letter room code");
  const buttons = event.target.querySelectorAll("button");
  buttons.forEach((b) => (b.disabled = true));
  try {
    seat = null;
    enter(await api(action === "create" ? "/api/rooms" : `/api/rooms/${code}/join`,
      { name: $("name").value, points: Number($("points").value) }));
  } catch (error) {
    toast(error.status ? error.message : "No connection. Check your internet.");
  }
  buttons.forEach((b) => (b.disabled = false));
});

$("charForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.target.querySelector("button");
  button.disabled = true;
  try {
    await api(`/api/rooms/${seat.code}/characters`,
      { name: $("cName").value, power: Number($("cPower").value), start_price: Number($("cPrice").value) });
    event.target.reset();
    $("cName").focus();
  } catch (error) {
    toast(error.message);
  }
  button.disabled = false;
  await refresh();
});

$("bidForm").addEventListener("submit", (event) => {
  event.preventDefault();
  act("bid", { lot: data.room.lot, amount: Number($("bidAmount").value) }, event.target.querySelector("button"));
  $("bidAmount").value = "";
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const d = button.dataset;
  if (d.add !== undefined) act("bid", { lot: data.room.lot, amount: Number(d.amount) });
  else if (d.ready) act("ready", { ready: d.ready === "true" }, button);
  else if (d.start !== undefined) act("start", {}, button);
  else if (d.removePlayer) act("remove-player", { player_id: Number(d.removePlayer) }, button);
  else if (d.removeCharacter) act("remove-character", { character_id: Number(d.removeCharacter) }, button);
  else if (d.leave !== undefined) {
    if (data.room.status === "lobby") await api(`/api/rooms/${seat.code}/remove-player`, { player_id: data.me }).catch(() => {});
    leave();
  } else if (d.invite !== undefined || button.id === "roomChip") {
    const link = `${location.origin}/?room=${seat.code}`;
    navigator.clipboard?.writeText(link).then(() => toast("Invite link copied"), () => toast(link)) ?? toast(link);
  }
});

const invited = new URLSearchParams(location.search).get("room")?.toUpperCase();
if (invited) $("code").value = invited;
if (seat && (!invited || invited === seat.code)) enter(seat);
else { seat = null; $("home").hidden = false; }
