export interface Env {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  ASSETS?: Fetcher;
  APP_NAME?: string;
  MAX_UPLOAD_BYTES?: string;
  GLOBAL_LOCK_PASSCODE?: string;
  DASHBOARD_LOCK_PASSCODE?: string;
  CLOUDFLARE_ACCOUNT_EMAIL?: string;
}
