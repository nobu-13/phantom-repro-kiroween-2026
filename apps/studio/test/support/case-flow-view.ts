// UI TEST DATA: the case flow view of the bundled synthetic candy-counter case, as the main-process adapter builds it
// from the real product case flow (test/main/case-flow-adapter.test.ts checks this copy against a live run; the engine
// code digest and the bound plan digest, which bind the generator source, are compared by shape only). It is a plan:
// NOT_RUN, no verdict. Renderer tests use it so that they need no main process.
import type { CaseFlowResult, CaseFlowView } from '../../src/shared/case-flow-view.ts';

export const CASE_FLOW_VIEW: CaseFlowView = {
  "format": "phantom-repro/studio-case-flow-view/v1",
  "caseId": "candy-counter",
  "synthetic": true,
  "executable": false,
  "executionStatus": "NOT_RUN",
  "verdict": "NONE",
  "intake": {
    "caseDigest": "sha256:7d32b01b215caccfb7aa3f082d9562c9a90bb3217cd25ed0a75bdf5a80441ba0",
    "profile": "node-local-process/v1",
    "sourceKind": "synthetic_fixture",
    "license": "Apache-2.0",
    "licenseAssurance": "DECLARED_NOT_VERIFIED",
    "reproContractDigest": "sha256:9b98923f4ab58ea9171123ef0cfff99619cce292763c59535ca9da05953b2bd5",
    "changeSetDigest": "sha256:048bb04b3dfe131de633f6ce47f17a0eede542e98fbd7392decfeb9db0cf6d41",
    "referenceAppSnapshotDigest": "sha256:9e3fc621886d5032a7601a605fcf7a8e43b8a432b32f25d3d3e0e4e4f07d1034",
    "before": {
      "name": "candy-counter",
      "version": "1.0.0",
      "artifactDigest": "sha256:c1cc468eb8eb9155f9e8f34ba64eff3e1b027d22162d57c387fd584e2b504e08"
    },
    "after": {
      "name": "candy-counter",
      "version": "1.1.0",
      "artifactDigest": "sha256:a0a52f9c57353859988124497518b57924cb59191b454494c1ec6b3de82bd746"
    },
    "references": {
      "R0": "sha256:a4e33732a3e7c5fdcccd4e2bef9f64760b20fa0f8bebf56aa7dd545e3cb94f4f",
      "R1": "sha256:00e9b4108fb85d91f21557f7f5dc6ac9164545f9c3c0c3bb4acab1487a787cab"
    },
    "scenarios": [
      {
        "scenarioId": "scenario-wrapper-only-candy",
        "inputDigest": "sha256:c89d66602da4018a4671c406c1bf7dce93953923e1b426792524bd3e942517a8"
      },
      {
        "scenarioId": "scenario-plain-bag",
        "inputDigest": "sha256:98788efe815dcbfde00c0bc1ad240ccd3146afd81d7646c5e35d3c801a9fa68f"
      }
    ]
  },
  "engine": {
    "engineId": "phantom-engine",
    "engineVersion": "1.0.0",
    "codeDigest": "sha256:e0cba79f9e6c97cf0e4eb7b369d489943058fcbd00063e3b87215db214377f1c",
    "staticPolicySha256": "faf2788774e07ed3e4a4f244ad7b375140dd72cf6f568114457736ebce17006a",
    "caseShape": "dependency-feed-sequence/v1",
    "driverExport": "tallyBag",
    "factoryExport": "createCounter",
    "feedMethod": "add",
    "totalMethod": "total",
    "relationDigest": "sha256:0d8da51eab3cb5c058bfcaf4565c6635f5deb0965766dd213bcdcf5be43eff25"
  },
  "candidates": {
    "P0": {
      "cell": "P0",
      "candidateId": "phantom-candy-counter-p0",
      "candidateDigest": "sha256:67ffc633fc4aa77de6af1d78535105e01a4dea69bd01682dce1c2273c78c8bb1",
      "manifestDigest": "sha256:bb856ed03d8d685a3e2953bf70c550abe03c55cab1af44794467aa68051bc513",
      "derivation": "generated_from_relation",
      "dependency": {
        "name": "candy-counter",
        "version": "1.0.0",
        "artifactDigest": "sha256:c1cc468eb8eb9155f9e8f34ba64eff3e1b027d22162d57c387fd584e2b504e08"
      },
      "files": [
        {
          "path": "package.json",
          "sha256": "9af74f684744af261c51f409361015e2efaef7781803e89cd1bc57f58617d326",
          "bytes": 267
        },
        {
          "path": "src/phantom-entry.mjs",
          "sha256": "e539864688bb568f9289296682c93e064fc43556673e09b02d6ef620ff3dd20d",
          "bytes": 2394
        }
      ]
    },
    "P1": {
      "cell": "P1",
      "candidateId": "phantom-candy-counter-p1",
      "candidateDigest": "sha256:7116763ee6bed0f2f98443a755b5c65d11fd82a5013c59343cc552ff12ab3737",
      "manifestDigest": "sha256:e1a4cfd1ad90ad018bd3d42a698cbf96362fa84b788d42a5445f62c43f8f6ffb",
      "derivation": "apply_same_change_set_to_p0",
      "dependency": {
        "name": "candy-counter",
        "version": "1.1.0",
        "artifactDigest": "sha256:a0a52f9c57353859988124497518b57924cb59191b454494c1ec6b3de82bd746"
      },
      "files": [
        {
          "path": "package.json",
          "sha256": "0089938f6b48824b4ea9bbebe189b39efb19f168c03e8c7a89a006c1125da4cb",
          "bytes": 267
        },
        {
          "path": "src/phantom-entry.mjs",
          "sha256": "e539864688bb568f9289296682c93e064fc43556673e09b02d6ef620ff3dd20d",
          "bytes": 2394
        }
      ]
    }
  },
  "plan": {
    "planDigest": "sha256:37ee4b39759b3eee7c825b200067bdc71ce84261b68867ed88ebbeb26642c415",
    "draftPlanDigest": "sha256:79a580e8cf30b0d33145755aea5f218543d833d4da16222b83428a752774a8b6",
    "runId": "cli-candy-counter",
    "status": "CANDIDATES_BOUND",
    "cells": [
      {
        "cell": "R0",
        "role": "REFERENCE_BEFORE",
        "status": "REFERENCE_BUNDLE_READY",
        "bundleDigest": "sha256:a4e33732a3e7c5fdcccd4e2bef9f64760b20fa0f8bebf56aa7dd545e3cb94f4f",
        "dependency": "candy-counter@1.0.0"
      },
      {
        "cell": "R1",
        "role": "REFERENCE_AFTER",
        "status": "REFERENCE_BUNDLE_READY",
        "bundleDigest": "sha256:00e9b4108fb85d91f21557f7f5dc6ac9164545f9c3c0c3bb4acab1487a787cab",
        "dependency": "candy-counter@1.1.0"
      },
      {
        "cell": "P0",
        "role": "PHANTOM_BEFORE",
        "status": "CANDIDATE_BOUND",
        "bundleDigest": "sha256:e2341365fcc5d012343a2bec0a52a89a6869b1e223c1def8b59e98dafd226934",
        "candidateDigest": "sha256:67ffc633fc4aa77de6af1d78535105e01a4dea69bd01682dce1c2273c78c8bb1",
        "dependency": "candy-counter@1.0.0"
      },
      {
        "cell": "P1",
        "role": "PHANTOM_AFTER",
        "status": "CANDIDATE_BOUND",
        "bundleDigest": "sha256:2afbb3fba6b9466240a0e99613587229a37d79f7172cb712a17409030a056913",
        "candidateDigest": "sha256:7116763ee6bed0f2f98443a755b5c65d11fd82a5013c59343cc552ff12ab3737",
        "dependency": "candy-counter@1.1.0"
      }
    ],
    "totals": {
      "trials": 24,
      "vms": 24,
      "trialsByCell": {
        "R0": 6,
        "R1": 6,
        "P0": 6,
        "P1": 6
      }
    },
    "trials": [
      {
        "trialId": "cli-candy-counter-r0-s1-t1",
        "cell": "R0",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 1,
        "vmName": "prc-bbeba5c1e2d9afdd",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r0-s1-t2",
        "cell": "R0",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 2,
        "vmName": "prc-d9ea2df509e07107",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r0-s1-t3",
        "cell": "R0",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 3,
        "vmName": "prc-1384b4b17e7e6fbe",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r1-s1-t1",
        "cell": "R1",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 1,
        "vmName": "prc-6b39c47256b52d1d",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r1-s1-t2",
        "cell": "R1",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 2,
        "vmName": "prc-6b502ff153461b78",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r1-s1-t3",
        "cell": "R1",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 3,
        "vmName": "prc-275cd9a951070bb7",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p0-s1-t1",
        "cell": "P0",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 1,
        "vmName": "prc-3e173ae0c9503527",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p0-s1-t2",
        "cell": "P0",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 2,
        "vmName": "prc-b5e6215653b38c4d",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p0-s1-t3",
        "cell": "P0",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 3,
        "vmName": "prc-fc4719e40f5a04a6",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p1-s1-t1",
        "cell": "P1",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 1,
        "vmName": "prc-f1a89722696f313f",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p1-s1-t2",
        "cell": "P1",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 2,
        "vmName": "prc-e4eb419a64b2b58e",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p1-s1-t3",
        "cell": "P1",
        "scenarioId": "scenario-wrapper-only-candy",
        "trialNumber": 3,
        "vmName": "prc-e6c8a7333d2ab327",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r0-s2-t1",
        "cell": "R0",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 1,
        "vmName": "prc-706c707e8d27c87e",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r0-s2-t2",
        "cell": "R0",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 2,
        "vmName": "prc-fe79b2c2b4cba1d5",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r0-s2-t3",
        "cell": "R0",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 3,
        "vmName": "prc-7bc47e80cf6ce8c1",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r1-s2-t1",
        "cell": "R1",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 1,
        "vmName": "prc-ae9a92fcdc925ba8",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r1-s2-t2",
        "cell": "R1",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 2,
        "vmName": "prc-0feac1a451dec91c",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-r1-s2-t3",
        "cell": "R1",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 3,
        "vmName": "prc-a31cc94be22cc57c",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p0-s2-t1",
        "cell": "P0",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 1,
        "vmName": "prc-61e3bbe0ae36c94e",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p0-s2-t2",
        "cell": "P0",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 2,
        "vmName": "prc-2bb23b85d2073a55",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p0-s2-t3",
        "cell": "P0",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 3,
        "vmName": "prc-2994d0ee87b33a6f",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p1-s2-t1",
        "cell": "P1",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 1,
        "vmName": "prc-6690855c4816882d",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p1-s2-t2",
        "cell": "P1",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 2,
        "vmName": "prc-846afb95ccdb2ba6",
        "executionStatus": "NOT_RUN"
      },
      {
        "trialId": "cli-candy-counter-p1-s2-t3",
        "cell": "P1",
        "scenarioId": "scenario-plain-bag",
        "trialNumber": 3,
        "vmName": "prc-bc476fbcf9f3b8dc",
        "executionStatus": "NOT_RUN"
      }
    ]
  }
};

export function makeCaseFlowView(edit: (v: any) => void = () => {}): CaseFlowView {
  const v = structuredClone(CASE_FLOW_VIEW) as any;
  edit(v);
  return v as CaseFlowView;
}

export const GENERATED: CaseFlowResult = { kind: 'generated', view: CASE_FLOW_VIEW };
