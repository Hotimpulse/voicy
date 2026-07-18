import type { VoicyApi } from "../../preload/index";

declare global {
  interface Window {
    voicy: VoicyApi;
  }
}
