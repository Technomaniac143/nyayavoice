// Picks the implementation of each swappable service from configuration (SRS-N-008, SRS-D-002).
// Demo Mode forces upload, local and mocks. Otherwise TRANSPORT, STORAGE, SPEECH and LLM each
// choose their own implementation. Sarvam and real LLMs arrive in Phase 3.
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { loadDemoCases } from '../demo/cases.js';
import { MockLlmService } from './llm/MockLlmService.js';
import type { LlmService } from './llm/LlmService.js';
import type { MaskingService } from './masking/MaskingService.js';
import { RuleBasedMasker } from './masking/RuleBasedMasker.js';
import { MockSpeechService } from './speech/MockSpeechService.js';
import { SarvamSpeechService } from './speech/SarvamSpeechService.js';
import { GeminiLlmService } from './llm/GeminiLlmService.js';
import type { SpeechService } from './speech/SpeechService.js';
import { LocalWriteOnceStorage } from './storage/LocalWriteOnceStorage.js';
import { S3WriteOnceStorage } from './storage/S3WriteOnceStorage.js';
import type { StorageService } from './storage/StorageService.js';
import { AgoraTransport } from './transport/agora/AgoraTransport.js';
import { CloudRecordingClient } from './transport/agora/cloudRecording.js';
import type { TransportService } from './transport/TransportService.js';
import { UploadTransport } from './transport/UploadTransport.js';

export interface Services {
  transport: TransportService;
  speech: SpeechService;
  masking: MaskingService;
  llm: LlmService;
  storage: StorageService;
}

export function createStorage(): StorageService {
  if (config.services.storage === 's3') {
    const s = config.s3;
    return new S3WriteOnceStorage(s.bucket(), {
      sse: s.sse,
      config: {
        region: s.region,
        endpoint: s.endpoint,
        forcePathStyle: s.forcePathStyle,
        credentials: s.accessKeyId && s.secretAccessKey ? { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey } : undefined,
      },
    });
  }
  return new LocalWriteOnceStorage(config.storageDir);
}

export function createTransport(): TransportService {
  if (config.services.transport !== 'agora') return new UploadTransport();
  // AGORA_DEV_ALLOW_LOCAL_STORAGE is a test-only escape hatch for exercising the kiosk's
  // join-failure fallback without a bucket. Real recordings cannot land on local disk.
  if (config.services.storage !== 's3' && process.env.AGORA_DEV_ALLOW_LOCAL_STORAGE !== 'true') {
    throw new Error('TRANSPORT=agora needs STORAGE=s3: Cloud Recording writes straight to our bucket (SRS-T-006).');
  }
  const a = config.agora;
  return new AgoraTransport(
    getPool,
    {
      appId: a.appId(),
      appCertificate: a.appCertificate(),
      tokenTtlSeconds: a.tokenTtlSeconds,
      maxIdleSeconds: a.maxIdleSeconds,
      storage: {
        vendor: a.storageVendor,
        region: a.storageRegion,
        bucket: config.s3.bucket(),
        accessKey: a.storageAccessKey(),
        secretKey: a.storageSecretKey(),
      },
    },
    new CloudRecordingClient({ appId: a.appId(), customerId: a.customerId(), customerSecret: a.customerSecret(), base: a.restBase }),
  );
}

export function createSpeech(): SpeechService {
  if (config.services.speech !== 'sarvam') return new MockSpeechService();
  const s = config.sarvam;
  return new SarvamSpeechService({
    apiKey: s.apiKey(),
    sttModel: s.sttModel,
    translateModel: s.translateModel,
    ttsModel: s.ttsModel,
    ttsSpeaker: s.ttsSpeaker,
  });
}

export function createLlm(): LlmService {
  if (config.services.llm !== 'gemini') return new MockLlmService();
  return new GeminiLlmService({ apiKey: config.gemini.apiKey(), model: config.gemini.model, minGapMs: config.gemini.minGapMs });
}

export function createServices(): Services {
  return {
    transport: createTransport(),
    speech: createSpeech(),
    // The name dictionary comes from the seed cases. NER is the P1 follow-up (SRS-M-003).
    masking: new RuleBasedMasker(loadDemoCases().flatMap((c) => c.names)),
    llm: createLlm(),
    storage: createStorage(),
  };
}
