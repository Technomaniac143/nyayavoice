export interface Language {
  code: string;
  english: string;
  native: string;
  browserCode: string;
}

export interface AppConfig {
  demoMode: boolean;
  speechProvider: 'demo' | 'sarvam' | 'browser';
  llmProvider: string;
  llmKeyConfigured: boolean;
  sarvamConfigured: boolean;
  languages: Language[];
}

export interface FieldValue {
  value: string;
  value_original_language: string;
  original_language_quote: string;
  source: 'complainant_verbatim' | 'complainant_paraphrased' | 'ai_inferred' | 'officer_entered';
  audio_timestamp: string | null;
  recording_id: string | null;
  start_sec: number | null;
  end_sec: number | null;
  grounded: boolean;
  officer_edited?: boolean;
}

export type FieldKey = 'incident_date_time' | 'location' | 'description' | 'accused' | 'witnesses' | 'property_or_injury' | 'reason_for_delay';
export const FIELD_KEYS: FieldKey[] = ['incident_date_time', 'location', 'description', 'accused', 'witnesses', 'property_or_injury', 'reason_for_delay'];
export const LIST_KEYS: FieldKey[] = ['accused', 'witnesses'];
export const FIELD_LABELS: Record<FieldKey, string> = {
  incident_date_time: 'Date and time of incident',
  location: 'Place of incident',
  description: 'What happened',
  accused: 'Accused / persons involved',
  witnesses: 'Witnesses',
  property_or_injury: 'Property lost or injury',
  reason_for_delay: 'Reason for delay in reporting',
};

export type FirFields = {
  [K in FieldKey]: K extends 'accused' | 'witnesses' ? FieldValue[] : FieldValue | null;
};

export interface ReadbackSection {
  key: FieldKey;
  text: string;
  english: string;
}

export interface Flag {
  type: 'INCONSISTENCY' | 'ASSUMPTION' | 'ALLEGATION_VS_FACT' | 'MISSING';
  field: string;
  explanation: string;
  quote: string;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, opts: { method?: string; token?: string | null; json?: unknown; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.json !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.json !== undefined || opts.form ? 'POST' : 'GET'),
    headers,
    body: opts.form ?? (opts.json !== undefined ? JSON.stringify(opts.json) : undefined),
  });
  const body = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, body?.error ?? res.statusText);
  return body as T;
}

// Officer session (kept in sessionStorage so closing the tab logs out).
export const officerSession = {
  get token(): string | null {
    try {
      return sessionStorage.getItem('nv_officer_token');
    } catch {
      return null;
    }
  },
  get name(): string {
    try {
      return sessionStorage.getItem('nv_officer_name') ?? '';
    } catch {
      return '';
    }
  },
  set(token: string, name: string) {
    try {
      sessionStorage.setItem('nv_officer_token', token);
      sessionStorage.setItem('nv_officer_name', name);
    } catch {
      /* ignore */
    }
  },
  clear() {
    try {
      sessionStorage.removeItem('nv_officer_token');
      sessionStorage.removeItem('nv_officer_name');
    } catch {
      /* ignore */
    }
  },
};
