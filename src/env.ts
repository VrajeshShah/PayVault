export interface Bindings {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_ENV?: string;
  APP_VERSION?: string;
  DATABASE_LABEL?: string;
}

export interface Variables {
  requestId: string;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: Variables;
};
