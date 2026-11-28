import { createVM, sampFormat } from './playground.js';
import { newTextdraw } from './textdraw.js';

export const MAX_PLAYERS = 50;
export const INVALID_PLAYER_ID = 0xffff;
export const INVALID_TEXT_DRAW = 0xffff;
const MAX_GLOBAL_TD = 2048;
const MAX_PLAYER_TD = 256;

const PLAYER_STATE = { NONE: 0, ONFOOT: 1, DRIVER: 2, WASTED: 7, SPAWNED: 8 };
const PLAYER_COLORS = [0xff8c13ff, 0xc715ffff, 0x20b2aaff, 0xdc143cff, 0x6495edff, 0xf0e68cff, 0x778899ff, 0xff1493ff, 0xf4a460ff, 0xee82eeff, 0xffd720ff, 0x8b4513ff, 0x4949a0ff, 0x148b8bff, 0x14ff7fff, 0x556b2fff];
const DEATH_RESPAWN_MS = 1500;

const hex = (color) => ((color >>> 8) & 0xffffff).toString(16).toUpperCase().padStart(6, '0');

export async function createWorld(emit, { cwd, logpoints = [], coverage = false } = {}) {
  const players = new Map();
  const vehicles = new Map();
  const timers = new Map();
  const svars = new Map();
  const classes = [];
  const globalTds = new Map();
  const globalShown = new Map();
  const queue = [];
  let timerSeq = 0;
  let vehicleSeq = 0;
  let depth = 0;
  let flushing = false;
  let gamemodeText = 'Blank Script';
  let kickHintShown = false;
  let vm;

  const log = (text, kind = 'log') => emit('console', { text, kind });
  const player = (id) => players.get(id) || null;
  const later = (fn) => queue.push(fn);

  const visibleFor = (pl) => {
    const list = [];
    for (const [id, td] of globalTds) if (globalShown.get(id)?.has(pl.id)) list.push({ ...td, id, kind: 'global' });
    for (const [id, td] of pl.tds) if (td.shown) list.push({ ...td, id, kind: 'player' });
    return list;
  };

  const snapshot = () => ({
    players: [...players.values()].map(({ pvars, dialog, tds, ...p }) => ({ ...p, dialog, pvars: Object.fromEntries(pvars), textdraws: visibleFor(players.get(p.id)), tdCount: tds.size })),
    globalTextdraws: globalTds.size,
    vehicles: vehicles.size,
    timers: timers.size,
    gamemodeText,
  });

  function fire(name, ...args) {
    if (!vm || !vm.has(name)) return undefined;
    if (depth++ === 0 && !flushing) emit('busy');
    let result;
    try { result = vm.call(name, ...args); } finally { depth--; }
    if (depth === 0 && !flushing) {
      flushing = true;
      while (queue.length) queue.shift()();
      flushing = false;
      emit('state', snapshot());
      emit('idle');
    }
    return result;
  }

  const settle = () => {
    if (depth || flushing) return;
    flushing = true;
    while (queue.length) queue.shift()();
    flushing = false;
    emit('state', snapshot());
  };

  function packArgs(fmt, p, start) {
    const args = [];
    let ai = start;
    for (const t of fmt) {
      if (ai >= p.length) break;
      const addr = p[ai++];
      if (t === 's' || t === 'z') args.push(vm.string(addr));
      else if (t === 'f') args.push({ float: vm.float(addr) });
      else if (t === 'a') throw new Error('arrays ("a") em SetTimerEx/CallLocalFunction ainda não são suportados');
      else args.push(vm.cell(addr));
    }
    return args;
  }

  function sendTo(id, color, text) {
    if (players.has(id)) emit('chat', { to: id, color: hex(color), text });
  }

  function connect(name) {
    let id = 0;
    while (players.has(id)) id++;
    if (id >= MAX_PLAYERS) return -1;
    players.set(id, {
      id, name, color: PLAYER_COLORS[id % PLAYER_COLORS.length], money: 0, score: 0, health: 100, armour: 0,
      x: 0, y: 0, z: 3, angle: 0, interior: 0, world: 0, skin: 0, team: 255, wanted: 0, weapon: 0,
      state: PLAYER_STATE.NONE, vehicle: 0, admin: false, controllable: true, spawn: null, dialog: null, pvars: new Map(),
      tds: new Map(), tdSelect: null,
    });
    log(`[join] ${name} has joined the server (${id}:127.0.0.1)`);
    fire('OnPlayerConnect', id);
    if (players.has(id)) fire('OnPlayerRequestClass', id, 0);
    settle();
    return id;
  }

  function disconnect(id, reason) {
    const p = player(id);
    if (!p) return;
    fire('OnPlayerDisconnect', id, reason);
    players.delete(id);
    for (const set of globalShown.values()) set.delete(id);
    log(`[part] ${p.name} has left the server (${id}:${reason})`);
    emit('dialog', { playerid: id, dialog: null });
    settle();
  }

  function spawn(id) {
    const p = player(id);
    if (!p) return;
    const info = p.spawn || classes[0];
    if (info) Object.assign(p, { x: info.x, y: info.y, z: info.z, angle: info.angle, skin: info.skin, team: info.team ?? p.team });
    Object.assign(p, { health: 100, armour: 0, state: PLAYER_STATE.ONFOOT, vehicle: 0 });
    fire('OnPlayerSpawn', id);
    settle();
  }

  function requestSpawn(id) {
    if (!players.has(id)) return;
    if (fire('OnPlayerRequestSpawn', id) !== 0) spawn(id);
    settle();
  }

  function kill(id, killerid = INVALID_PLAYER_ID, reason = 255) {
    const p = player(id);
    if (!p || p.state === PLAYER_STATE.WASTED) return;
    Object.assign(p, { health: 0, state: PLAYER_STATE.WASTED, vehicle: 0 });
    fire('OnPlayerDeath', id, killerid, reason);
    settle();
    setTimeout(() => players.get(id)?.state === PLAYER_STATE.WASTED && spawn(id), DEATH_RESPAWN_MS);
  }

  function chat(id, text) {
    const p = player(id);
    if (!p || !text) return;
    if (text[0] === '/') return command(id, text);
    const r = fire('OnPlayerText', id, text);
    if (r !== 0) {
      log(`[chat] [${p.name}]: ${text}`);
      for (const other of players.keys()) emit('chat', { to: other, color: hex(p.color), text: `${p.name}: {FFFFFF}${text}` });
    }
    settle();
  }

  function command(id, cmdtext) {
    const ok = fire('OnPlayerCommandText', id, cmdtext);
    if (!ok && players.has(id)) sendTo(id, 0xffffffff, 'SERVER: Unknown command.');
    settle();
  }

  function dialogResponse(id, dialogid, response, listitem, inputtext) {
    const p = player(id);
    if (!p?.dialog || p.dialog.id !== dialogid) return;
    const d = p.dialog;
    p.dialog = null;
    emit('dialog', { playerid: id, dialog: null });
    if (d.style === 2 || d.style === 4 || d.style === 5) {
      const rows = d.info.replace(/\n+$/, '').split('\n');
      if (d.style === 5) rows.shift();
      inputtext = listitem >= 0 && listitem < rows.length ? rows[listitem].split('\t')[0] : '';
    }
    fire('OnDialogResponse', id, dialogid, response ? 1 : 0, listitem, inputtext || '');
    settle();
  }

  const ok = (fn) => (p) => (players.has(p[1]) ? fn(players.get(p[1]), p) : 0);
  const okVeh = (fn) => (p) => (vehicles.has(p[1]) ? fn(vehicles.get(p[1]), p) : 0);
  const noop = () => 1;
  const F = (p, i) => vm.c2f(p[i]);

  function kickLater(id, reason, label) {
    if (!kickHintShown) {
      kickHintShown = true;
      log('Dica: no servidor real, mensagens enviadas logo antes do Kick/Ban costumam não chegar ao jogador. Use um timer curto antes de expulsar.', 'hint');
    }
    later(() => {
      const pl = player(id);
      if (pl) log(`[${label}] ${pl.name} (${id})`);
      disconnect(id, reason);
    });
    return 1;
  }

  function createVehicle(model, x, y, z, angle, c1, c2) {
    const id = ++vehicleSeq;
    vehicles.set(id, { model, x, y, z, angle, color1: c1, color2: c2, health: 1000 });
    return id;
  }

  const natives = {
    print: (p) => (log(vm.string(p[1]), 'print'), 1),
    printf: (p) => (log(sampFormat(vm, vm.string(p[1]), p, 2), 'print'), 1),
    format: (p) => (vm.setString(p[1], sampFormat(vm, vm.string(p[3]), p, 4), p[2]), 1),
    floatstr: (p) => vm.f2c(parseFloat(vm.string(p[1])) || 0),
    GetTickCount: () => performance.now() | 0,
    GetMaxPlayers: () => MAX_PLAYERS,
    GetPlayerPoolSize: () => (players.size ? Math.max(...players.keys()) : -1),
    gettime(p) {
      const d = new Date();
      if (p[1]) vm.setCell(p[1], d.getHours());
      if (p[2]) vm.setCell(p[2], d.getMinutes());
      if (p[3]) vm.setCell(p[3], d.getSeconds());
      return (Date.now() / 1000) | 0;
    },
    getdate(p) {
      const d = new Date();
      if (p[1]) vm.setCell(p[1], d.getFullYear());
      if (p[2]) vm.setCell(p[2], d.getMonth() + 1);
      if (p[3]) vm.setCell(p[3], d.getDate());
      return Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5);
    },
    SetGameModeText: (p) => ((gamemodeText = vm.string(p[1])), 1),
    SendRconCommand: (p) => (log(`[rcon] ${vm.string(p[1])}`), 1),

    SetTimer(p) {
      return startTimer(vm.string(p[1]), p[2], p[3], []);
    },
    SetTimerEx(p) {
      return startTimer(vm.string(p[1]), p[2], p[3], packArgs(vm.string(p[4]), p, 5));
    },
    KillTimer(p) {
      const t = timers.get(p[1]);
      if (!t) return 0;
      clearTimeout(t);
      clearInterval(t);
      timers.delete(p[1]);
      return 1;
    },
    CallLocalFunction: (p) => fire(vm.string(p[1]), ...packArgs(vm.string(p[2]), p, 3)) ?? 0,
    CallRemoteFunction: (p) => fire(vm.string(p[1]), ...packArgs(vm.string(p[2]), p, 3)) ?? 0,

    SendClientMessage: ok((pl, p) => (sendTo(pl.id, p[2], vm.string(p[3])), 1)),
    SendClientMessageToAll(p) {
      const text = vm.string(p[2]);
      for (const id of players.keys()) sendTo(id, p[1], text);
      return 1;
    },
    SendPlayerMessageToPlayer: ok((pl, p) => {
      const from = player(p[2]);
      if (from) sendTo(pl.id, from.color, `${from.name}: {FFFFFF}${vm.string(p[3])}`);
      return 1;
    }),
    SendPlayerMessageToAll(p) {
      const from = player(p[1]);
      if (!from) return 0;
      for (const id of players.keys()) sendTo(id, from.color, `${from.name}: {FFFFFF}${vm.string(p[2])}`);
      return 1;
    },
    GameTextForPlayer: ok((pl, p) => (emit('gametext', { to: pl.id, text: vm.string(p[2]), time: p[3], style: p[4] }), 1)),
    GameTextForAll(p) {
      for (const id of players.keys()) emit('gametext', { to: id, text: vm.string(p[1]), time: p[2], style: p[3] });
      return 1;
    },
    ShowPlayerDialog: ok((pl, p) => {
      if (p[2] < 0) {
        pl.dialog = null;
        emit('dialog', { playerid: pl.id, dialog: null });
        return 1;
      }
      pl.dialog = { id: p[2], style: p[3], caption: vm.string(p[4]), info: vm.string(p[5]), button1: vm.string(p[6]), button2: vm.string(p[7]) };
      emit('dialog', { playerid: pl.id, dialog: pl.dialog });
      return 1;
    }),

    IsPlayerConnected: (p) => (players.has(p[1]) ? 1 : 0),
    IsPlayerNPC: () => 0,
    IsPlayerAdmin: ok((pl) => (pl.admin ? 1 : 0)),
    Kick: ok((pl) => kickLater(pl.id, 2, 'kick')),
    Ban: ok((pl) => kickLater(pl.id, 2, 'ban')),
    BanEx: ok((pl, p) => kickLater(pl.id, 2, `ban: ${vm.string(p[2])}`)),
    GetPlayerName: ok((pl, p) => (vm.setString(p[2], pl.name, p[3]), pl.name.length)),
    SetPlayerName: ok((pl, p) => {
      const name = vm.string(p[2]);
      if (name === pl.name) return 0;
      if (!/^[\w\[\]\$@=().]{3,24}$/.test(name) || [...players.values()].some((o) => o.name.toLowerCase() === name.toLowerCase())) return -1;
      pl.name = name;
      return 1;
    }),
    GetPlayerIp: ok((pl, p) => (vm.setString(p[2], '127.0.0.1', p[3]), 1)),
    GetPlayerPing: ok(() => 12),
    GetPlayerState: ok((pl) => pl.state),

    SetSpawnInfo: ok((pl, p) => ((pl.spawn = { team: p[2], skin: p[3], x: F(p, 4), y: F(p, 5), z: F(p, 6), angle: F(p, 7) }), 1)),
    SpawnPlayer: ok((pl) => (later(() => spawn(pl.id)), 1)),
    AddPlayerClass: (p) => classes.push({ skin: p[1], x: F(p, 2), y: F(p, 3), z: F(p, 4), angle: F(p, 5) }) - 1,
    AddPlayerClassEx: (p) => classes.push({ team: p[1], skin: p[2], x: F(p, 3), y: F(p, 4), z: F(p, 5), angle: F(p, 6) }) - 1,

    SetPlayerPos: ok((pl, p) => (Object.assign(pl, { x: F(p, 2), y: F(p, 3), z: F(p, 4) }), 1)),
    SetPlayerPosFindZ: ok((pl, p) => (Object.assign(pl, { x: F(p, 2), y: F(p, 3), z: F(p, 4) }), 1)),
    GetPlayerPos: ok((pl, p) => (vm.setFloat(p[2], pl.x), vm.setFloat(p[3], pl.y), vm.setFloat(p[4], pl.z), 1)),
    SetPlayerFacingAngle: ok((pl, p) => ((pl.angle = F(p, 2)), 1)),
    GetPlayerFacingAngle: ok((pl, p) => (vm.setFloat(p[2], pl.angle), 1)),
    IsPlayerInRangeOfPoint: ok((pl, p) => (Math.hypot(pl.x - F(p, 3), pl.y - F(p, 4), pl.z - F(p, 5)) <= F(p, 2) ? 1 : 0)),
    GetPlayerDistanceFromPoint: (p) => {
      const pl = player(p[1]);
      return vm.f2c(pl ? Math.hypot(pl.x - F(p, 2), pl.y - F(p, 3), pl.z - F(p, 4)) : 0);
    },
    SetPlayerInterior: ok((pl, p) => ((pl.interior = p[2]), 1)),
    GetPlayerInterior: ok((pl) => pl.interior),
    SetPlayerVirtualWorld: ok((pl, p) => ((pl.world = p[2]), 1)),
    GetPlayerVirtualWorld: ok((pl) => pl.world),

    SetPlayerHealth: ok((pl, p) => {
      pl.health = F(p, 2);
      if (pl.health <= 0 && pl.state !== PLAYER_STATE.WASTED && pl.state !== PLAYER_STATE.NONE) later(() => kill(pl.id));
      return 1;
    }),
    GetPlayerHealth: ok((pl, p) => (vm.setFloat(p[2], pl.health), 1)),
    SetPlayerArmour: ok((pl, p) => ((pl.armour = F(p, 2)), 1)),
    GetPlayerArmour: ok((pl, p) => (vm.setFloat(p[2], pl.armour), 1)),
    GivePlayerMoney: ok((pl, p) => ((pl.money = (pl.money + p[2]) | 0), 1)),
    GetPlayerMoney: ok((pl) => pl.money),
    ResetPlayerMoney: ok((pl) => ((pl.money = 0), 1)),
    SetPlayerScore: ok((pl, p) => ((pl.score = p[2]), 1)),
    GetPlayerScore: ok((pl) => pl.score),
    SetPlayerSkin: ok((pl, p) => ((pl.skin = p[2]), 1)),
    GetPlayerSkin: ok((pl) => pl.skin),
    SetPlayerColor: ok((pl, p) => ((pl.color = p[2]), 1)),
    GetPlayerColor: ok((pl) => pl.color),
    SetPlayerTeam: ok((pl, p) => ((pl.team = p[2]), 1)),
    GetPlayerTeam: ok((pl) => pl.team),
    SetPlayerWantedLevel: ok((pl, p) => ((pl.wanted = p[2]), 1)),
    GetPlayerWantedLevel: ok((pl) => pl.wanted),
    GivePlayerWeapon: ok((pl, p) => ((pl.weapon = p[2]), 1)),
    ResetPlayerWeapons: ok((pl) => ((pl.weapon = 0), 1)),
    GetPlayerWeapon: ok((pl) => pl.weapon),
    TogglePlayerControllable: ok((pl, p) => ((pl.controllable = !!p[2]), 1)),

    CreateVehicle: (p) => createVehicle(p[1], F(p, 2), F(p, 3), F(p, 4), F(p, 5), p[6], p[7]),
    AddStaticVehicle: (p) => createVehicle(p[1], F(p, 2), F(p, 3), F(p, 4), F(p, 5), p[6], p[7]),
    AddStaticVehicleEx: (p) => createVehicle(p[1], F(p, 2), F(p, 3), F(p, 4), F(p, 5), p[6], p[7]),
    DestroyVehicle(p) {
      if (!vehicles.delete(p[1])) return 0;
      for (const pl of players.values()) if (pl.vehicle === p[1]) Object.assign(pl, { vehicle: 0, state: PLAYER_STATE.ONFOOT });
      return 1;
    },
    GetVehicleModel: okVeh((v) => v.model),
    GetVehiclePos: okVeh((v, p) => (vm.setFloat(p[2], v.x), vm.setFloat(p[3], v.y), vm.setFloat(p[4], v.z), 1)),
    SetVehiclePos: okVeh((v, p) => (Object.assign(v, { x: F(p, 2), y: F(p, 3), z: F(p, 4) }), 1)),
    SetVehicleZAngle: okVeh((v, p) => ((v.angle = F(p, 2)), 1)),
    SetVehicleHealth: okVeh((v, p) => ((v.health = F(p, 2)), 1)),
    GetVehicleHealth: okVeh((v, p) => (vm.setFloat(p[2], v.health), 1)),
    RepairVehicle: okVeh((v) => ((v.health = 1000), 1)),
    ChangeVehicleColor: okVeh((v, p) => (Object.assign(v, { color1: p[2], color2: p[3] }), 1)),
    PutPlayerInVehicle: ok((pl, p) => {
      const v = vehicles.get(p[2]);
      if (!v) return 0;
      Object.assign(pl, { vehicle: p[2], state: p[3] === 0 ? PLAYER_STATE.DRIVER : 3, x: v.x, y: v.y, z: v.z });
      return 1;
    }),
    RemovePlayerFromVehicle: ok((pl) => (Object.assign(pl, { vehicle: 0, state: PLAYER_STATE.ONFOOT }), 1)),
    GetPlayerVehicleID: ok((pl) => pl.vehicle),
    IsPlayerInAnyVehicle: ok((pl) => (pl.vehicle ? 1 : 0)),
    IsPlayerInVehicle: ok((pl, p) => (pl.vehicle === p[2] ? 1 : 0)),

    SetPVarInt: ok((pl, p) => (pl.pvars.set(vm.string(p[2]), p[3]), 1)),
    GetPVarInt: ok((pl, p) => { const v = pl.pvars.get(vm.string(p[2])); return typeof v === 'number' ? v : 0; }),
    SetPVarFloat: ok((pl, p) => (pl.pvars.set(vm.string(p[2]), { float: F(p, 3) }), 1)),
    GetPVarFloat: (p) => vm.f2c(player(p[1])?.pvars.get(vm.string(p[2]))?.float || 0),
    SetPVarString: ok((pl, p) => (pl.pvars.set(vm.string(p[2]), String(vm.string(p[3]))), 1)),
    GetPVarString: ok((pl, p) => {
      const v = pl.pvars.get(vm.string(p[2]));
      vm.setString(p[3], typeof v === 'string' ? v : '', p[4]);
      return typeof v === 'string' ? v.length : 0;
    }),
    DeletePVar: ok((pl, p) => (pl.pvars.delete(vm.string(p[2])) ? 1 : 0)),
    SetSVarInt: (p) => (svars.set(vm.string(p[1]), p[2]), 1),
    GetSVarInt: (p) => { const v = svars.get(vm.string(p[1])); return typeof v === 'number' ? v : 0; },
    SetSVarString: (p) => (svars.set(vm.string(p[1]), String(vm.string(p[2]))), 1),
    GetSVarString(p) {
      const v = svars.get(vm.string(p[1]));
      vm.setString(p[2], typeof v === 'string' ? v : '', p[3]);
      return typeof v === 'string' ? v.length : 0;
    },
    DeleteSVar: (p) => (svars.delete(vm.string(p[1])) ? 1 : 0),

    sscanf: (p) => sscanf(p),

    TextDrawCreate(p) {
      let id = 0;
      while (globalTds.has(id)) id++;
      if (id >= MAX_GLOBAL_TD) return INVALID_TEXT_DRAW;
      globalTds.set(id, newTextdraw({ x: F(p, 1), y: F(p, 2), text: vm.string(p[3]) }));
      return id;
    },
    TextDrawDestroy(p) {
      globalShown.delete(p[1]);
      return globalTds.delete(p[1]) ? 1 : 0;
    },
    TextDrawShowForPlayer(p) {
      if (!globalTds.has(p[2]) || !players.has(p[1])) return 0;
      if (!globalShown.has(p[2])) globalShown.set(p[2], new Set());
      globalShown.get(p[2]).add(p[1]);
      return 1;
    },
    TextDrawHideForPlayer(p) {
      globalShown.get(p[2])?.delete(p[1]);
      return globalTds.has(p[2]) ? 1 : 0;
    },
    TextDrawShowForAll(p) {
      if (!globalTds.has(p[1])) return 0;
      globalShown.set(p[1], new Set(players.keys()));
      return 1;
    },
    TextDrawHideForAll(p) {
      globalShown.delete(p[1]);
      return globalTds.has(p[1]) ? 1 : 0;
    },
    TextDrawIsVisibleForPlayer: (p) => (globalShown.get(p[2])?.has(p[1]) ? 1 : 0),
    IsValidTextDraw: (p) => (globalTds.has(p[1]) ? 1 : 0),
    TextDrawIsValid: (p) => (globalTds.has(p[1]) ? 1 : 0),

    CreatePlayerTextDraw: ok((pl, p) => {
      let id = 0;
      while (pl.tds.has(id)) id++;
      if (id >= MAX_PLAYER_TD) return INVALID_TEXT_DRAW;
      pl.tds.set(id, { ...newTextdraw({ x: F(p, 2), y: F(p, 3), text: vm.string(p[4]) }), shown: false });
      return id;
    }),
    PlayerTextDrawDestroy: ok((pl, p) => (pl.tds.delete(p[2]) ? 1 : 0)),
    PlayerTextDrawShow: ok((pl, p) => { const td = pl.tds.get(p[2]); if (!td) return 0; td.shown = true; return 1; }),
    PlayerTextDrawHide: ok((pl, p) => { const td = pl.tds.get(p[2]); if (!td) return 0; td.shown = false; return 1; }),
    IsValidPlayerTextDraw: ok((pl, p) => (pl.tds.has(p[2]) ? 1 : 0)),
    PlayerTextDrawIsValid: ok((pl, p) => (pl.tds.has(p[2]) ? 1 : 0)),
    PlayerTextDrawIsVisible: ok((pl, p) => (pl.tds.get(p[2])?.shown ? 1 : 0)),
    IsPlayerTextDrawVisible: ok((pl, p) => (pl.tds.get(p[2])?.shown ? 1 : 0)),

    SelectTextDraw: ok((pl, p) => ((pl.tdSelect = p[2] >>> 0), 1)),
    CancelSelectTextDraw: ok((pl) => ((pl.tdSelect = null), 1)),
  };

  const TD_PROPS = {
    LetterSize: (td, p, i) => Object.assign(td, { letterW: F(p, i), letterH: F(p, i + 1) }),
    TextSize: (td, p, i) => Object.assign(td, { textW: F(p, i), textH: F(p, i + 1) }),
    Alignment: (td, p, i) => (td.align = p[i]),
    Color: (td, p, i) => (td.color = p[i] >>> 0),
    UseBox: (td, p, i) => (td.box = !!p[i]),
    BoxColor: (td, p, i) => (td.boxColor = p[i] >>> 0),
    SetShadow: (td, p, i) => (td.shadow = p[i]),
    SetOutline: (td, p, i) => (td.outline = p[i]),
    BackgroundColor: (td, p, i) => (td.bgColor = p[i] >>> 0),
    Font: (td, p, i) => (td.font = p[i]),
    SetProportional: (td, p, i) => (td.proportional = !!p[i]),
    SetSelectable: (td, p, i) => (td.selectable = !!p[i]),
    SetString: (td, p, i) => (td.text = vm.string(p[i])),
    SetPreviewModel: (td, p, i) => (td.model = p[i]),
    SetPreviewRot: (td, p, i) => Object.assign(td, { rotX: F(p, i), rotY: F(p, i + 1), rotZ: F(p, i + 2), zoom: p.length > i + 3 ? F(p, i + 3) : 1 }),
    SetPreviewVehCol: (td, p, i) => Object.assign(td, { vc1: p[i], vc2: p[i + 1] }),
  };
  TD_PROPS.Colour = TD_PROPS.Color;
  TD_PROPS.BoxColour = TD_PROPS.BoxColor;
  TD_PROPS.BackgroundColour = TD_PROPS.BackgroundColor;
  TD_PROPS.SetPreviewVehicleColours = TD_PROPS.SetPreviewVehCol;
  for (const [name, set] of Object.entries(TD_PROPS)) {
    natives['TextDraw' + name] = (p) => {
      const td = globalTds.get(p[1]);
      if (!td) return 0;
      set(td, p, 2);
      return 1;
    };
    natives['PlayerTextDraw' + name] = (p) => {
      const td = players.get(p[1])?.tds.get(p[2]);
      if (!td) return 0;
      set(td, p, 3);
      return 1;
    };
  }

  for (const name of ['SetPlayerTime', 'SetWorldTime', 'SetWeather', 'SetPlayerWeather', 'PlayerPlaySound', 'ShowPlayerMarkers',
    'ShowNameTags', 'UsePlayerPedAnims', 'DisableInteriorEnterExits', 'EnableStuntBonusForAll', 'SetPlayerCameraPos',
    'SetPlayerCameraLookAt', 'SetCameraBehindPlayer', 'ApplyAnimation', 'ClearAnimations', 'SetPlayerSpecialAction',
    'SetPlayerCheckpoint', 'DisablePlayerCheckpoint', 'SetPlayerMapIcon', 'RemovePlayerMapIcon', 'LimitGlobalChatRadius',
    'SetNameTagDrawDistance', 'AllowInteriorWeapons', 'SetGravity', 'SetPlayerDrunkLevel', 'SetPlayerSkillLevel',
    'ManualVehicleEngineAndLights', 'EnableTirePopping', 'AllowAdminTeleport', 'SetDeathDropAmount']) natives[name] = noop;

  function startTimer(name, interval, repeating, args) {
    const id = ++timerSeq;
    const ms = Math.max(interval | 0, 1);
    const tick = () => {
      if (!repeating) timers.delete(id);
      fire(name, ...args);
    };
    timers.set(id, repeating ? setInterval(tick, ms) : setTimeout(tick, ms));
    return id;
  }

  function findPlayer(token) {
    if (/^\d+$/.test(token)) return players.has(+token) ? +token : INVALID_PLAYER_ID;
    const t = token.toLowerCase();
    const all = [...players.values()];
    const hit = all.find((pl) => pl.name.toLowerCase() === t) || all.find((pl) => pl.name.toLowerCase().startsWith(t)) || all.find((pl) => pl.name.toLowerCase().includes(t));
    return hit ? hit.id : INVALID_PLAYER_ID;
  }

  function parseSpecs(fmt) {
    const specs = [];
    let quiet = false;
    for (let i = 0; i < fmt.length; i++) {
      const c = fmt[i];
      if (c === ' ') continue;
      if (c === '{') { quiet = true; continue; }
      if (c === '}') { quiet = false; continue; }
      if (c === 'p' && fmt[i + 1] === '<') {
        specs.push({ delim: fmt[i + 2] });
        i += 3;
        continue;
      }
      const spec = { type: c.toLowerCase(), optional: c !== c.toLowerCase(), quiet, size: 0, def: '' };
      if (fmt[i + 1] === '(') {
        const end = fmt.indexOf(')', i);
        spec.def = fmt.slice(i + 2, end);
        i = end;
      }
      if (fmt[i + 1] === '[') {
        const end = fmt.indexOf(']', i);
        spec.size = parseInt(fmt.slice(i + 2, end), 10) || 0;
        i = end;
      }
      specs.push(spec);
    }
    return specs;
  }

  function sscanf(p) {
    const input = vm.string(p[1]);
    const specs = parseSpecs(vm.string(p[2]));
    const last = specs.reduce((acc, s, i) => (s.type ? i : acc), -1);
    let pos = 0;
    let ai = 3;
    let delim = null;
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      if (s.delim !== undefined) { delim = s.delim; continue; }
      const isSep = (ch) => ch === ' ' || ch === delim;
      while (pos < input.length && isSep(input[pos])) pos++;
      let token;
      if (s.type === 's' && i === last) {
        token = input.slice(pos).trimEnd();
        pos = input.length;
      } else {
        const start = pos;
        while (pos < input.length && !isSep(input[pos])) pos++;
        token = input.slice(start, pos);
      }
      if (token === '\u0001') token = '';
      if (!token) {
        if (!s.optional) return i + 1;
        token = s.def || ('idhxbonl'.includes(s.type) ? '0' : 'fg'.includes(s.type) ? '0.0' : '');
      }
      let value;
      switch (s.type) {
        case 'i': case 'd': if (!/^[-+]?\d+$/.test(token)) return i + 1; value = parseInt(token, 10) | 0; break;
        case 'h': case 'x': if (!/^(0x)?[0-9a-f]+$/i.test(token)) return i + 1; value = parseInt(token.replace(/^0x/i, ''), 16) | 0; break;
        case 'b': if (!/^[01]+$/.test(token)) return i + 1; value = parseInt(token, 2) | 0; break;
        case 'o': if (!/^[0-7]+$/.test(token)) return i + 1; value = parseInt(token, 8) | 0; break;
        case 'n': value = Number(token) | 0; if (Number.isNaN(Number(token))) return i + 1; break;
        case 'l': value = /^(1|true|sim|s|y|yes)$/i.test(token) ? 1 : 0; break;
        case 'c': value = token.charCodeAt(0) & 0xff; break;
        case 'f': case 'g': value = parseFloat(token); if (Number.isNaN(value)) return i + 1; break;
        case 'u': case 'r': case 'q': value = token ? findPlayer(token) : INVALID_PLAYER_ID; break;
        case 's': case 'z': value = token; break;
        default: throw new Error(`o especificador "${s.type}" do sscanf ainda não é suportado no Playground`);
      }
      if (s.quiet) continue;
      if (ai >= p.length) return 0;
      const addr = p[ai++];
      if (s.type === 'f' || s.type === 'g') vm.setFloat(addr, value);
      else if (s.type === 's' || s.type === 'z') {
        if (!s.size) log('sscanf: string sem tamanho no formato. Use "s[32]" em vez de "s".', 'hint');
        vm.setString(addr, value, s.size || 32);
      } else vm.setCell(addr, value);
    }
    return 0;
  }

  return {
    async load(amx) {
      vm = await createVM({ natives, cwd, onError: (e) => emit('error', e), onLogpoint: (d) => emit('logpoint', d) });
      vm.load(amx);
      vm.setLogpoints(logpoints);
      vm.setCoverage(coverage);
      if (vm.missing.length) emit('missing', vm.missing);
      if (vm.has('main')) fire('main');
      fire('OnGameModeInit');
      settle();
    },
    connect,
    disconnect: (id) => disconnect(id, 1),
    chat,
    requestSpawn,
    kill: (id) => kill(id),
    dialogResponse,
    readVars(playerid, playerDims) {
      const dims = new Set(playerDims);
      const valid = players.has(playerid);
      return vm.readGlobals((sym) => (sym.ident === 3 && dims.has(sym.dims[0]) ? (valid ? playerid : -1) : null));
    },
    setLogpoints: (list) => vm?.setLogpoints(list) ?? 0,
    setCoverage: (on) => vm?.setCoverage(on),
    coverage: () => vm?.coverage() ?? {},
    clickTextdraw(id, kind, tdid) {
      const pl = player(id);
      if (!pl || pl.tdSelect === null) return;
      if (kind === 'player') fire('OnPlayerClickPlayerTextDraw', id, tdid);
      else fire('OnPlayerClickTextDraw', id, tdid);
      settle();
    },
    cancelSelect(id) {
      const pl = player(id);
      if (!pl || pl.tdSelect === null) return;
      pl.tdSelect = null;
      fire('OnPlayerClickTextDraw', id, INVALID_TEXT_DRAW);
      settle();
    },
    setAdmin(id, value) {
      const pl = player(id);
      if (pl) pl.admin = !!value;
      settle();
    },
    stop() {
      fire('OnGameModeExit');
      for (const t of timers.values()) { clearTimeout(t); clearInterval(t); }
      timers.clear();
    },
    snapshot,
    natives: Object.keys(natives),
  };
}
