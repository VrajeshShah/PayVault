export interface AuthUser {
  email: string;
  name: string;
  picture: string;
}

export interface Bindings {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_ENV?: string;
  APP_VERSION?: string;
  DATABASE_LABEL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  ALLOWED_EMAILS?: string;
  APP_URL?: string;
  DEV_AUTH_BYPASS?: string;
}

export interface Variables {
  requestId: string;
  authUser?: AuthUser;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: Variables;
};
