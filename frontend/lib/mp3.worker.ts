import { encodeMp3 } from "./mp3-encode";

self.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    self.postMessage(encodeMp3(data));
  } catch {
    self.postMessage(null);
  }
};
