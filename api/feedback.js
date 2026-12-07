import { handleFeedback } from '../server/feedback.js';

export default function handler(req, res) {
  return handleFeedback(req, res);
}
