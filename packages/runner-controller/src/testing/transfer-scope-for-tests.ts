// TEST-ONLY Transfer Scope issuance (HD-0029 WP-C C2). Not exported from the package entry point; no production module
// imports src/testing/. A scope only lets a transport over a registered fake process adapter accept the 19 expected
// transfer commands of one probe trial; nothing here can start a program.
import { issueTestTransferScope, type TransferScopeInput } from '../transfer-scope.ts';

export function issueTransferScopeForTests(input: TransferScopeInput): ReturnType<typeof issueTestTransferScope> {
  return issueTestTransferScope(input);
}
