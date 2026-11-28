import { createHash } from 'node:crypto';

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Hash of one FIR version, chained to the previous version's hash. */
export function versionHash(input: {
  statementId: string;
  version: number;
  fieldsJson: string;
  author: string;
  reason: string;
  prevHash: string | null;
  createdAt: string;
}): string {
  return sha256(
    JSON.stringify([
      input.statementId,
      input.version,
      input.fieldsJson,
      input.author,
      input.reason,
      input.prevHash ?? '',
      input.createdAt,
    ]),
  );
}
