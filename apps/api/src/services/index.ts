// Picks the implementation of each swappable service (SRS-N-008, SRS-D-002).
// Phase 1 only has the Demo Mode implementations. Real ones are added here behind the
// same interfaces: Agora (Phase 2), Sarvam and the LLM (Phase 3).
import { config } from '../config.js';
import { loadDemoCases } from '../demo/cases.js';
import { MockLlmService } from './llm/MockLlmService.js';
import type { LlmService } from './llm/LlmService.js';
import type { MaskingService } from './masking/MaskingService.js';
import { RuleBasedMasker } from './masking/RuleBasedMasker.js';
import { MockSpeechService } from './speech/MockSpeechService.js';
import type { SpeechService } from './speech/SpeechService.js';
import { LocalWriteOnceStorage } from './storage/LocalWriteOnceStorage.js';
import type { StorageService } from './storage/StorageService.js';
import type { TransportService } from './transport/TransportService.js';
import { UploadTransport } from './transport/UploadTransport.js';

export interface Services {
  transport: TransportService;
  speech: SpeechService;
  masking: MaskingService;
  llm: LlmService;
  storage: StorageService;
}

export function createServices(): Services {
  if (!config.demoMode) {
    throw new Error(
      'Only Demo Mode is implemented in Phase 1. Set DEMO_MODE=true. Real transport, speech and LLM services arrive in Phases 2-3.',
    );
  }
  return {
    transport: new UploadTransport(),
    speech: new MockSpeechService(),
    // Demo name dictionary comes from the seed cases. NER is the P1 follow-up (SRS-M-003).
    masking: new RuleBasedMasker(loadDemoCases().flatMap((c) => c.names)),
    llm: new MockLlmService(),
    storage: new LocalWriteOnceStorage(config.storageDir),
  };
}
