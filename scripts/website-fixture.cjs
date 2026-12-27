// Local SOCKS5 fixture for both packaged cores. Replies to DNS inside the
// association and terminates TCP itself. There is deliberately no forwarding.
const net = require('node:net');
const dgram = require('node:dgram');
const { once } = require('node:events');

async function websiteFixture(t) {
  const state = { requests: [], dns: [], targets: [], sockets: new Set(), ip: [8,8,8,8], delay: 0, close: false };
  const udp = dgram.createSocket('udp4');
  udp.bind(0, '127.0.0.1');
  await once(udp,'listening');
  const address = Buffer.from([1,127,0,0,1,udp.address().port >> 8, udp.address().port & 255]);
  udp.on('message', (packet, peer) => {
    if (packet[3] !== 1 || packet.length < 27) return;
    const query = packet.subarray(10);
    let offset = 12;
    const labels = [];
    while (query[offset]) {
      const length = query[offset++];
      labels.push(query.toString('ascii',offset,offset+length));
      offset += length;
    }
    if (offset + 5 > query.length) return;
    const isA = query.readUInt16BE(offset + 1) === 1;
    state.dns.push(labels.join('.'));
    const header = Buffer.from(query.subarray(0,offset+5));
    header.writeUInt16BE(0x8180, 2);
    header.writeUInt16BE(isA ? 1 : 0, 6);
    header.writeUInt32BE(0, 8);
    const rr = Buffer.from(isA ? [192,12,0,1,0,1,0,0,0,60,0,4,...state.ip] : []);
    udp.send(Buffer.concat([packet.subarray(0,10), header, rr]), peer.port, peer.address);
  });
  const server = net.createServer(socket => {
    state.sockets.add(socket);
    socket.on('close', () => state.sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    let phase = 0, buffer = Buffer.alloc(0);
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer,chunk]);
      if (phase === 0) {
        if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return;
        buffer = buffer.subarray(2 + buffer[1]);
        phase = 1;
        socket.write(Buffer.from([5,0]));
      }
      if (phase === 1) {
        if (buffer.length < 5) return;
        const length = buffer[3] === 3 ? 7 + buffer[4] : buffer[3] === 4 ? 22 : 10;
        if (buffer.length < length) return;
        if (buffer[1] === 3) phase = 2;
        else {
          state.targets.push(buffer.subarray(3,length).toString('hex'));
          phase = 3;
        }
        buffer = buffer.subarray(length);
        socket.write(Buffer.concat([Buffer.from([5,0,0]),address]));
      }
      if (phase !== 3 || !buffer.length) return;
      if (buffer[0] !== 72 || buffer.length > 65536) return socket.destroy();
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) return;
      state.requests.push(buffer.subarray(0,end).toString());
      buffer = buffer.subarray(end+4);
      setTimeout(() => {
        if (socket.destroyed) return;
        socket.write('HTTP/1.1 204 No Content\r\n' + (state.close ? 'Connection: close\r\n' : '') + '\r\n');
        if (state.close) socket.end();
      }, state.delay);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server,'listening');
  t.after(() => {
    for (const socket of state.sockets) socket.destroy();
    udp.close();
    server.close();
  });
  return Object.assign(state, { port: server.address().port });
}
module.exports = { websiteFixture };
