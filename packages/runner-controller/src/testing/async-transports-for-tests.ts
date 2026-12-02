// TEST-ONLY asynchronous transport registration (B2 async boundary hardening). Not exported from the package entry
// point; no production module imports src/testing/. Neither path can start a program.
import { AsyncRealLimaTransport } from '../async-process-transport.ts';
import type { AsyncProcessAdapter } from '../async-process-supervisor.ts';
import type { AsyncLimaTransport } from '../lima-backend.ts';
import type { LimaCommandContext } from '../lima-command.ts';
import { recordTestProcessAdapter } from '../transport-authority.ts';
import { recordTestTransport } from '../transport-authority-view.ts';

export function registerAsyncTestTransport<T extends AsyncLimaTransport>(transport: T): T {
  recordTestTransport(transport);
  return transport;
}

export function asyncRealTransportWithFakeAdapterForTests(adapter: AsyncProcessAdapter, context: LimaCommandContext): AsyncRealLimaTransport {
  recordTestProcessAdapter(adapter);
  return AsyncRealLimaTransport.withTestAdapter(adapter, context);
}
