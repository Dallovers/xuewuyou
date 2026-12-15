'use strict';

/**
 * 自主探究双人实时协作实验室（A07，基于现有 Socket.IO /community 命名空间与 JWT 登录鉴权）。
 * 负责：创建/加入/退出协作房、器材控制权申请与移交、经共享协议校验的配置同步、
 * 运行态同步与断线重连快照恢复。
 */

const crypto = require('node:crypto');
const contract = require('../../shared/exploration-contract.cjs');

const MAX_ROOM_MEMBERS = 4;
const MAX_ROOMS = 200;
const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeRoomCode(existing) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i += 1) code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
    if (!existing.has(code)) return code;
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

module.exports = function createExplorationCollab({ store }) {
  const rooms = new Map(); // code -> room
  const socketRooms = new Map(); // socket.id -> Set<roomCode>
  let ns = null;
  let sweepTimer = null;

  function userNick(socket, uid) {
    if (socket && socket.data && socket.data.nick) return socket.data.nick;
    try {
      const profile = store.get('community', 'main', {})?.profiles?.[uid];
      if (profile && profile.nick) return profile.nick;
      const user = store.get('users', uid, {});
      return user?.nick || user?.username || '同学';
    } catch {
      return '同学';
    }
  }

  function publicMembers(room) {
    return [...room.members.values()].map((m) => ({
      uid: m.uid,
      nick: m.nick,
      isHost: m.uid === room.hostUid,
      isController: m.uid === room.controllerUid
    }));
  }

  function publicRoom(room, includeSnapshot = true) {
    return {
      code: room.code,
      hostUid: room.hostUid,
      controllerUid: room.controllerUid,
      controllerNick: room.members.get(room.controllerUid)?.nick || '',
      version: room.version,
      scene: contract.cloneJson(room.scene),
      running: room.running,
      time: room.time,
      runtimeSnapshot: includeSnapshot && room.runtimeSnapshot ? contract.cloneJson(room.runtimeSnapshot) : null,
      members: publicMembers(room),
      updatedAt: room.updatedAt
    };
  }

  function channel(code) {
    return `exp-room:${code}`;
  }

  function leaveRoom(socket, code) {
    const room = rooms.get(code);
    const joined = socketRooms.get(socket.id);
    if (joined) {
      joined.delete(code);
      if (!joined.size) socketRooms.delete(socket.id);
    }
    socket.leave(channel(code));
    if (!room) return;
    const uid = socket.data.uid;
    const member = room.members.get(uid);
    if (!member) return;
    member.socketIds.delete(socket.id);
    if (member.socketIds.size > 0) return;

    room.members.delete(uid);
    if (room.members.size === 0) {
      rooms.delete(code);
      return;
    }
    if (room.hostUid === uid) {
      room.hostUid = room.members.keys().next().value;
    }
    if (room.controllerUid === uid) {
      room.controllerUid = room.members.keys().next().value;
    }
    room.updatedAt = Date.now();
    if (ns) {
      ns.to(channel(code)).emit('exploration:members', {
        roomCode: code,
        hostUid: room.hostUid,
        controllerUid: room.controllerUid,
        controllerNick: room.members.get(room.controllerUid)?.nick || '',
        members: publicMembers(room)
      });
    }
  }

  function cleanupIdleRooms() {
    const now = Date.now();
    for (const [code, room] of rooms) {
      if (room.members.size === 0 || now - room.updatedAt > ROOM_IDLE_TTL_MS) {
        rooms.delete(code);
      }
    }
  }

  function attach(namespace) {
    ns = namespace;
    if (!sweepTimer) {
      sweepTimer = setInterval(cleanupIdleRooms, 5 * 60 * 1000);
      sweepTimer.unref();
    }

    ns.on('connection', (socket) => {
      const uid = socket.data && socket.data.uid;
      if (!uid) return;

      const reply = (ack, payload) => { if (typeof ack === 'function') ack(payload); };

      socket.on('exploration:create', (payload, ack) => {
        try {
          cleanupIdleRooms();
          if (rooms.size >= MAX_ROOMS) {
            return reply(ack, { ok: false, code: 'ROOM_LIMIT', error: '当前在线协作实验室已达上限，请稍后重试' });
          }
          const rawScene = payload && payload.scene ? payload.scene : contract.createDefaultScene('pendulum');
          const scene = contract.validateScene(rawScene);
          const code = makeRoomCode(rooms);
          const nick = userNick(socket, uid);
          const now = Date.now();
          const room = {
            code,
            hostUid: uid,
            controllerUid: uid,
            version: 1,
            scene,
            running: false,
            time: 0,
            runtimeSnapshot: payload && payload.runtimeSnapshot && typeof payload.runtimeSnapshot === 'object' ? contract.cloneJson(payload.runtimeSnapshot) : null,
            members: new Map([[uid, { uid, nick, socketIds: new Set([socket.id]) }]]),
            createdAt: now,
            updatedAt: now
          };
          rooms.set(code, room);
          if (!socketRooms.has(socket.id)) socketRooms.set(socket.id, new Set());
          socketRooms.get(socket.id).add(code);
          socket.join(channel(code));
          reply(ack, { ok: true, room: publicRoom(room, true) });
        } catch (err) {
          reply(ack, { ok: false, code: err.code || 'INVALID_SCENE', error: err.message || '创建协作房失败' });
        }
      });

      socket.on('exploration:join', (payload, ack) => {
        const code = String(payload && payload.roomCode || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          return reply(ack, { ok: false, code: 'ROOM_NOT_FOUND', error: `找不到协作房间 ${code}` });
        }
        const existing = room.members.get(uid);
        if (!existing && room.members.size >= MAX_ROOM_MEMBERS) {
          return reply(ack, { ok: false, code: 'ROOM_FULL', error: `房间人数已满（上限 ${MAX_ROOM_MEMBERS} 人）` });
        }
        if (existing) {
          existing.socketIds.add(socket.id);
        } else {
          room.members.set(uid, { uid, nick: userNick(socket, uid), socketIds: new Set([socket.id]) });
        }
        if (!socketRooms.has(socket.id)) socketRooms.set(socket.id, new Set());
        socketRooms.get(socket.id).add(code);
        socket.join(channel(code));
        room.updatedAt = Date.now();

        ns.to(channel(code)).emit('exploration:members', {
          roomCode: code,
          hostUid: room.hostUid,
          controllerUid: room.controllerUid,
          controllerNick: room.members.get(room.controllerUid)?.nick || '',
          members: publicMembers(room)
        });
        reply(ack, { ok: true, room: publicRoom(room, true) });
      });

      socket.on('exploration:leave', (payload, ack) => {
        const code = String(payload && payload.roomCode || '').trim().toUpperCase();
        if (code) leaveRoom(socket, code);
        reply(ack, { ok: true });
      });

      socket.on('exploration:claim', (payload, ack) => {
        const code = String(payload && payload.roomCode || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room || !room.members.has(uid)) {
          return reply(ack, { ok: false, code: 'NOT_IN_ROOM', error: '当前不在该协作房间内' });
        }
        room.controllerUid = uid;
        room.updatedAt = Date.now();
        const event = {
          roomCode: code,
          controllerUid: uid,
          controllerNick: room.members.get(uid)?.nick || '',
          members: publicMembers(room)
        };
        ns.to(channel(code)).emit('exploration:control', event);
        reply(ack, { ok: true, ...event });
      });

      socket.on('exploration:op', (payload, ack) => {
        const code = String(payload && payload.roomCode || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room || !room.members.has(uid)) {
          return reply(ack, { ok: false, code: 'NOT_IN_ROOM', error: '当前不在该协作房间内' });
        }
        if (room.controllerUid !== uid) {
          return reply(ack, {
            ok: false,
            code: 'NOT_CONTROLLER',
            error: `当前由 ${room.members.get(room.controllerUid)?.nick || '同伴'} 持有控制权，请先点击“接管控制”`
          });
        }
        if (typeof payload.baseVersion === 'number' && payload.baseVersion !== room.version) {
          return reply(ack, {
            ok: false,
            code: 'VERSION_MISMATCH',
            error: '房间配置已更新，正在同步最新版本',
            room: publicRoom(room, true)
          });
        }
        try {
          let nextScene;
          if (Array.isArray(payload.operations)) {
            nextScene = contract.applyOperations(room.scene, payload.operations);
          } else if (payload.scene) {
            nextScene = contract.validateScene(payload.scene);
          } else {
            return reply(ack, { ok: false, code: 'INVALID_OP', error: '缺少 operations 或 scene' });
          }
          room.scene = nextScene;
          room.version += 1;
          room.running = false;
          room.time = 0;
          room.runtimeSnapshot = payload.runtimeSnapshot && typeof payload.runtimeSnapshot === 'object'
            ? contract.cloneJson(payload.runtimeSnapshot)
            : null;
          room.updatedAt = Date.now();

          const synced = {
            roomCode: code,
            version: room.version,
            actorUid: uid,
            actorNick: room.members.get(uid)?.nick || '',
            scene: contract.cloneJson(room.scene),
            runtimeSnapshot: room.runtimeSnapshot ? contract.cloneJson(room.runtimeSnapshot) : null
          };
          ns.to(channel(code)).emit('exploration:synced', synced);
          reply(ack, { ok: true, version: room.version, scene: synced.scene });
        } catch (err) {
          reply(ack, { ok: false, code: err.code || 'INVALID_OP', field: err.field || '', error: err.message });
        }
      });

      socket.on('exploration:run-state', (payload, ack) => {
        const code = String(payload && payload.roomCode || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room || !room.members.has(uid)) {
          return reply(ack, { ok: false, code: 'NOT_IN_ROOM', error: '当前不在该协作房间内' });
        }
        if (room.controllerUid !== uid) {
          return reply(ack, { ok: false, code: 'NOT_CONTROLLER', error: '只有当前控制者可控制运行状态' });
        }
        room.running = Boolean(payload && payload.running);
        if (typeof payload?.time === 'number' && Number.isFinite(payload.time) && payload.time >= 0) {
          room.time = payload.time;
        }
        if (payload && payload.runtimeSnapshot && typeof payload.runtimeSnapshot === 'object') {
          const serialized = JSON.stringify(payload.runtimeSnapshot);
          if (serialized.length <= 48000) {
            room.runtimeSnapshot = JSON.parse(serialized);
          }
        }
        room.updatedAt = Date.now();
        socket.to(channel(code)).emit('exploration:run-state', {
          roomCode: code,
          actorUid: uid,
          running: room.running,
          time: room.time,
          runtimeSnapshot: room.runtimeSnapshot ? contract.cloneJson(room.runtimeSnapshot) : null
        });
        reply(ack, { ok: true });
      });

      socket.on('disconnect', () => {
        const joined = socketRooms.get(socket.id);
        if (!joined) return;
        for (const code of [...joined]) leaveRoom(socket, code);
      });
    });

    return ns;
  }

  function close() {
    if (sweepTimer) { clearInterval(sweepTimer); sweepTimer = null; }
    rooms.clear();
    socketRooms.clear();
  }

  return { attach, close, rooms };
};
