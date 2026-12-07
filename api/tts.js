import { handleTts } from '../server/tts.js';

export default function handler(req, res) {
  return handleTts(req, res);
}
