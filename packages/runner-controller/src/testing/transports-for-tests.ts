// TEST-ONLY transport registration (B2 real execution readiness). Not exported from the package entry point; no
// production module imports src/testing/. A registered test double or a real transport over a registered fake adapter
// can drive the Lima backend in tests; neither can start a program, and neither makes a decision AUTHORIZED.
import type { LimaCommandContext } from '../lima-command.ts';
import type { LimaTransport } from '../lima-backend.ts';
import { RealLimaTransport, type ProcessAdapter } from '../process-transport.ts';
import { recordTestConfigWriter } from '../config-writer-authority.ts';
import { recordTestProcessAdapter } from '../transport-authority.ts';
import { recordTestTransport } from '../transport-authority-view.ts';

export function registerTestTransport<T extends LimaTransport>(transport: T): T {
  recordTestTransport(transport);
  return transport;
}

export function realTransportWithFakeAdapterForTests(adapter: ProcessAdapter, context: LimaCommandContext): RealLimaTransport {
  recordTestProcessAdapter(adapter);
  return RealLimaTransport.withTestAdapter(adapter, context);
}

// Stage 2B r7 audit P1: a test config writer (TEST_DOUBLE authority) for a backend bound to a verified configuration.
export function registerTestConfigWriter<T extends object>(writer: T): T {
  recordTestConfigWriter(writer);
  return writer;
}
