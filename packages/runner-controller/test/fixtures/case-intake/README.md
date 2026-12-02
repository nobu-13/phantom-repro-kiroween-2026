# Case Intake fixtures (HD-0023 T1)

Synthetic test data only. Nothing here is a real case, a measured value or Evidence.

- `candy-counter/case-package.json`: the Case Package v1 manifest of the existing synthetic candy-counter reference
  (`packages/candidate-generator/fixtures/reference/candy-counter-synthetic`, request
  `packages/candidate-generator/fixtures/requests/candy-counter-phantom.request.json`). Contract and ChangeSet are the
  request's sealed artifacts, unchanged; file SHA-256 values and the fixture package digests are those of `reference.json`.
- `candy-counter/file-sources.json`: the directory each Case Package part is read from. The tests read these files as
  bytes; they are never copied, executed, imported or evaluated.

The source licence is declared as the repository licence (Apache-2.0). Intake records it as declared, not verified.

## HD-0024 T5-A: public-format test data (公開形式を模したテスト)

- `public-format-case.ts`: builds an offline public case in the Case Package v2 format from the synthetic candy-counter
  bytes above. Repository URLs are under the reserved `.invalid` domain and commit ids are made up; the licence text is
  synthetic. No real public repository is named, fetched or read. A test that passes on this data shows only that the
  public-format code path works on synthetic bytes. It is not a verification against a real public repository.
