// Agora transport (PRD 5.2, SRS section 4).
// - One isolated channel per session, fir_session_<uuid> (SRS-T-001).
// - Short-lived tokens scoped to that channel and one uid, minted here. The App Certificate
//   never leaves the server (SRS-T-002, SRS-A-005).
// - A per-session AES-256-GCM2 key and salt, sent only to that session's kiosk and to the
//   recorder (SRS-T-004).
// - One Cloud Recording per answer, audio only, written straight to our Mumbai bucket
//   (SRS-T-006). Each recording is stopped on Done (SRS-T-008), and a sweeper stops anything
//   left running (SRS-T-009).
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
// agora-token is CommonJS, and Node's ESM loader exposes only its default export.
import agoraToken from 'agora-token';
const { RtcRole, RtcTokenBuilder } = agoraToken;
import type pg from 'pg';
import type { TransportSessionInfo } from '@nyaya/shared';
import { decrypt, encrypt } from '../../../pipeline/piiStore.js';
import type { RecordingRequest, ServerRecordingTransport } from '../TransportService.js';
import { CloudRecordingClient, CloudRecordingError, prefixPart } from './cloudRecording.js';

/** The kiosk's uid inside its own session channel. Each channel holds one session, so a constant is fine. */
export const KIOSK_UID = 1001;

export interface AgoraSettings {
  appId: string;
  appCertificate: string;
  tokenTtlSeconds: number;
  maxIdleSeconds: number;
  storage: { vendor: number; region: number; bucket: string; accessKey: string; secretKey: string };
}

export function channelFor(sessionId: string) {
  return `fir_session_${sessionId}`;
}

/** File prefix for one recording. Unique, so the defined file can be found by listing it. */
export function recordingPrefix(sessionId: string, recordingId: string) {
  return ['nyayavoice', prefixPart(sessionId), prefixPart(recordingId)];
}

export class AgoraTransport implements ServerRecordingTransport {
  readonly kind = 'agora' as const;

  constructor(
    private readonly db: () => Pick<pg.Pool, 'query'>,
    private readonly s: AgoraSettings,
    private readonly rec: CloudRecordingClient,
  ) {}

  private token(channel: string, uid: number, role: number) {
    const ttl = this.s.tokenTtlSeconds;
    return RtcTokenBuilder.buildTokenWithUid(this.s.appId, this.s.appCertificate, channel, uid, role, ttl, ttl);
  }

  private expiresAt() {
    return new Date(Date.now() + this.s.tokenTtlSeconds * 1000).toISOString();
  }

  private async keys(sessionId: string) {
    const r = await this.db().query<{ agora_channel: string; channel_key_enc: string }>(
      'SELECT agora_channel, channel_key_enc FROM fir_sessions WHERE id = $1',
      [sessionId],
    );
    const row = r.rows[0];
    if (!row?.agora_channel || !row.channel_key_enc) throw new Error(`Session ${sessionId} has no Agora channel`);
    return { channel: row.agora_channel, ...(JSON.parse(decrypt(row.channel_key_enc)) as { secret: string; saltBase64: string }) };
  }

  private async event(sessionId: string, event: string, detail?: unknown) {
    await this.db().query('INSERT INTO transport_events (session_id, event, detail) VALUES ($1,$2,$3)', [
      sessionId,
      event,
      detail === undefined ? null : JSON.stringify(detail),
    ]);
  }

  async startSession(sessionId: string): Promise<TransportSessionInfo> {
    const channel = channelFor(sessionId);
    // A fresh key and salt for every session (Agora: "use a new key and salt each time").
    const secret = randomBytes(24).toString('hex'); // 48 ASCII characters
    const saltBase64 = randomBytes(32).toString('base64'); // 32 bytes, as Cloud Recording requires
    await this.db().query(`UPDATE fir_sessions SET agora_channel = $2, channel_key_enc = $3 WHERE id = $1`, [
      sessionId,
      channel,
      encrypt(JSON.stringify({ secret, saltBase64 })),
    ]);
    await this.event(sessionId, 'channel_created', { channel });
    return {
      mode: 'agora',
      appId: this.s.appId,
      channel,
      uid: KIOSK_UID,
      token: this.token(channel, KIOSK_UID, RtcRole.PUBLISHER),
      expiresAt: this.expiresAt(),
      encryption: { mode: 'aes-256-gcm2', secret, saltBase64 },
      area: 'INDIA',
      proxyMode: 5,
    };
  }

  async renewToken(sessionId: string) {
    const { channel } = await this.keys(sessionId);
    return { token: this.token(channel, KIOSK_UID, RtcRole.PUBLISHER), expiresAt: this.expiresAt() };
  }

  async startRecording(sessionId: string, req: RecordingRequest) {
    const { channel, secret, saltBase64 } = await this.keys(sessionId);
    const recordingId = randomUUID();
    // The recorder joins as its own uid, which must not clash with the kiosk.
    const recorderUid = String(randomInt(100_000, 2_000_000_000));
    const prefix = recordingPrefix(sessionId, recordingId);
    await this.db().query(
      `INSERT INTO agora_recordings (id, session_id, question_id, kind, correction_of, base_version_id, cname,
         recorder_uid, file_prefix) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [recordingId, sessionId, req.questionId, req.kind, req.correctionOf ?? null, req.baseVersionId ?? null, channel,
        recorderUid, prefix.join('/')],
    );
    try {
      const resourceId = await this.rec.acquire(channel, recorderUid);
      const sid = await this.rec.start(resourceId, channel, recorderUid, {
        token: this.token(channel, Number(recorderUid), RtcRole.SUBSCRIBER),
        subscribeAudioUid: String(KIOSK_UID),
        maxIdleTime: this.s.maxIdleSeconds,
        encryption: { secret, saltBase64 },
        storage: { ...this.s.storage, fileNamePrefix: prefix },
      });
      await this.db().query(`UPDATE agora_recordings SET resource_id = $2, sid = $3, status = 'recording' WHERE id = $1`, [
        recordingId,
        resourceId,
        sid,
      ]);
      return { recordingId, recorderUid };
    } catch (e) {
      await this.db().query(`UPDATE agora_recordings SET status = 'failed', error = $2 WHERE id = $1`, [
        recordingId,
        String((e as Error).message).slice(0, 1000),
      ]);
      throw e;
    }
  }

  async stopRecording(sessionId: string, recordingId: string, times: { startMs?: number; endMs?: number }) {
    const r = await this.db().query<{ resource_id: string; sid: string; cname: string; recorder_uid: string; status: string; uploading_status: string | null }>(
      `SELECT resource_id, sid, cname, recorder_uid, status, uploading_status FROM agora_recordings WHERE id = $1 AND session_id = $2`,
      [recordingId, sessionId],
    );
    const row = r.rows[0];
    if (!row) throw new Error('unknown recording');
    if (row.status !== 'recording') return { uploadingStatus: row.uploading_status }; // idempotent (client retry)
    try {
      const out = await this.rec.stop(row.resource_id, row.sid, row.cname, row.recorder_uid);
      await this.db().query(
        `UPDATE agora_recordings SET status = 'stopped', stopped_at = clock_timestamp(), uploading_status = $2,
           client_start_ms = $3, client_end_ms = $4 WHERE id = $1`,
        [recordingId, out.uploadingStatus, times.startMs ?? null, times.endMs ?? null],
      );
      return { uploadingStatus: out.uploadingStatus };
    } catch (e) {
      const noFiles = e instanceof CloudRecordingError && e.noFilesRecorded;
      await this.db().query(`UPDATE agora_recordings SET status = 'failed', stopped_at = clock_timestamp(), error = $2 WHERE id = $1`, [
        recordingId,
        noFiles ? 'no audio reached the recorder' : String((e as Error).message).slice(0, 1000),
      ]);
      throw e;
    }
  }

  async endSession(sessionId: string) {
    const active = await this.db().query<{ id: string }>(
      `SELECT id FROM agora_recordings WHERE session_id = $1 AND status = 'recording'`,
      [sessionId],
    );
    for (const a of active.rows) await this.stopRecording(sessionId, a.id, {}).catch(() => {});
    await this.event(sessionId, 'session_ended', { stopped_recordings: active.rowCount });
  }

  async stopOrphans(): Promise<number> {
    const r = await this.db().query<{ id: string; session_id: string }>(
      `SELECT id, session_id FROM agora_recordings
       WHERE status IN ('starting','recording') AND started_at < clock_timestamp() - make_interval(secs => $1)`,
      [this.s.tokenTtlSeconds],
    );
    for (const o of r.rows) {
      await this.stopRecording(o.session_id, o.id, {}).catch(() => {});
      // Stopped recordings still get ingested and hashed: audio is never discarded (SRS-N-005).
      await this.db().query(
        `UPDATE agora_recordings SET error = coalesce(error || '; ', '') || 'stopped by sweeper (orphaned)',
           status = CASE WHEN status IN ('starting','recording') THEN 'orphaned' ELSE status END WHERE id = $1`,
        [o.id],
      );
      await this.event(o.session_id, 'orphan_stopped', { recording_id: o.id });
    }
    return r.rowCount ?? 0;
  }
}
