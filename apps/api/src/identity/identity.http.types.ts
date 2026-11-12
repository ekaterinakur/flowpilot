import type { Request } from 'express';
import type { SessionPrincipal } from './session.types.js';

export interface AuthenticatedRequest extends Request {
  principal: SessionPrincipal;
}
