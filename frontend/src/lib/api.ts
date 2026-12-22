import { DesktopAPI } from '../../bindings/github.com/vrajeshshah/payvault/index.js';
import type { AppInfo } from '../../bindings/github.com/vrajeshshah/payvault/internal/appservice/index.js';

export type ThemeName = 'dark' | 'light';
export type { AppInfo };

export async function getAppInfo(): Promise<AppInfo> {
  return DesktopAPI.GetAppInfo();
}

export async function setTheme(theme: ThemeName): Promise<void> {
  return DesktopAPI.SetTheme(theme);
}
