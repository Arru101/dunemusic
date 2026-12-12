export interface Env {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  ASSETS?: Fetcher;
  APP_NAME?: string;
  CLOUDFLARE_ACCOUNT_EMAIL?: string;
  MAX_UPLOAD_BYTES?: string;
}
