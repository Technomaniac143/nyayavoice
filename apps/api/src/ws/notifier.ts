// WebSocket push (SRS-P-009): tells the tablet when its read-back is ready. Connections are
// authenticated with the same tokens as REST (SRS-A-004). A kiosk socket only ever gets
// messages for its own session.
import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { WsMessage } from '@nyaya/shared';
import { verifyToken, type Principal } from '../auth/middleware.js';

export class Notifier {
  private sockets = new Map<WebSocket, Principal>();

  attach(server: Server) {
    const wss = new WebSocketServer({ server, path: '/ws' });
    wss.on('connection', (ws, req: IncomingMessage) => {
      const url = new URL(req.url ?? '', 'http://localhost');
      const p = verifyToken(url.searchParams.get('token'));
      if (!p) {
        ws.close(4401, 'unauthorised');
        return;
      }
      this.sockets.set(ws, p);
      ws.on('close', () => this.sockets.delete(ws));
    });
    return wss;
  }

  /** Send to the kiosk for this session, and to officers for list-level events. */
  notify(sessionId: string, msg: WsMessage) {
    const data = JSON.stringify(msg);
    for (const [ws, p] of this.sockets) {
      const forKiosk = p.role === 'kiosk' && p.sid === sessionId && msg.type !== 'statement_submitted';
      const forOfficer = p.role === 'officer' && msg.type === 'statement_submitted';
      if ((forKiosk || forOfficer) && ws.readyState === ws.OPEN) ws.send(data);
    }
  }
}
