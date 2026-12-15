const jwt = require('jsonwebtoken');
const config = require('../config');

let io = null;

// Socket.IO channel shared by the passenger app, the driver app and the admin dashboard.
// Rooms: user:<id> (every signed-in socket), trip:<id> (anyone watching a trip), admins (admin accounts only).
// Events out:
//   bus:location    -> trip room: live position, ETA and tracking state of a trip
//   tracking:status -> trip room and the assigned driver: GPS sharing switched on or off by an admin
//   trip:status     -> the assigned driver: trip started, ended or finished on arrival
//   live:update     -> admins: something changed on a live trip, refresh it
//   seat:update, notification -> as before
// In the full system this role is played by Nijhum's gateway; this module is a compatible stand-in.
function init(httpServer) {
  const { Server } = require('socket.io');
  io = new Server(httpServer, { cors: { origin: '*' } });
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      const p = jwt.verify(token, config.jwtSecret);
      socket.data.userId = p.sub;
      socket.data.role = p.role || 'passenger';
      next();
    } catch (e) { next(new Error('unauthenticated')); }
  });
  io.on('connection', (socket) => {
    socket.join(`user:${socket.data.userId}`);
    if (socket.data.role === 'admin') socket.join('admins');
    socket.on('trip:join', (tripId) => { if (typeof tripId === 'string' && tripId.length <= 64) socket.join(`trip:${tripId}`); });
    socket.on('trip:leave', (tripId) => { if (typeof tripId === 'string') socket.leave(`trip:${tripId}`); });
  });
  return io;
}

const toTrip = (tripId, event, payload) => { if (io) io.to(`trip:${tripId}`).emit(event, payload); };
const toUser = (userId, event, payload) => { if (io) io.to(`user:${userId}`).emit(event, payload); };
const toAdmins = (event, payload) => { if (io) io.to('admins').emit(event, payload); };

module.exports = { init, toTrip, toUser, toAdmins };
