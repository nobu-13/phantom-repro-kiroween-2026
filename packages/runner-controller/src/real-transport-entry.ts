// Production construction of the real Lima transport (B2 real execution readiness). Only from an AUTHORIZED execution
// gate decision; while REAL_EXECUTION_ENABLED is false this always throws, so no real transport exists.
import type { LimaCommandContext } from './lima-command.ts';
import { RealLimaTransport, type ProcessAdapter } from './process-transport.ts';

export function createRealLimaTransport(adapter: ProcessAdapter, context: LimaCommandContext, decision: unknown): RealLimaTransport {
  return RealLimaTransport.fromExecutionDecision(adapter, context, decision);
}
