export const MAX_FILE_BYTES = 128 * 1024 * 1024;
export const MAX_SAMPLES = 2_000_000;
export const MAX_BATCH_ITEMS = 256;
export const MAX_EXPANDED_BYTES = 256 * 1024 * 1024;
export const MAX_EXCEL_ROWS = 1_048_576;
export const MAX_COLUMNS = 256;

export class TrialIssue extends Error {
  constructor(code, detail, context = {}) {
    super(detail);
    this.detail = detail;
    this.code = code;
    Object.assign(this, context);
  }
}
