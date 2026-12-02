// The approved characters, shown from byte-identical copies of the approved PNGs (assets/characters/PROVENANCE.json).
// Their pixels are never changed: state is expressed only with surrounding glow, mist, opacity and badges in CSS, and
// with text. The central phantom stands for the thing under test; the character on the right stands for the
// verification state (WP-5 HD-3): PASS, FAIL, UNVERIFIED, REJECTED or NOT RUN, and none for ERROR, UNKNOWN or while
// verifying. A character never explains a state on its own: the status name and the reason codes are always text.
import { useState } from 'react';
import phantomUrl from '../../assets/characters/phantom.png';
import verificationPassUrl from '../../assets/characters/verification-pass.png';
import verificationFailUrl from '../../assets/characters/verification-fail.png';
import verificationNotRunUrl from '../../assets/characters/verification-not-run.png';
import verificationUnverifiedUrl from '../../assets/characters/verification-unverified.png';
import verificationRejectedUrl from '../../assets/characters/verification-rejected.png';
import type { ArtworkKey, DisplayStatus } from '../../../shared/status.ts';
import { presentationOf } from '../../../shared/status.ts';
import { Icon } from '../ui/Icon.tsx';

export type PhantomMood = 'idle' | 'loading' | 'pass' | 'fail' | 'unverified' | 'rejected' | 'error' | 'unknown';

export function moodOf(status: DisplayStatus, loading: boolean): PhantomMood {
  if (loading) return 'loading';
  switch (status) {
    case 'PASS':
      return 'pass';
    case 'FAIL':
      return 'fail';
    case 'UNVERIFIED':
      return 'unverified';
    case 'REJECTED':
      return 'rejected';
    case 'NOT_RUN':
      return 'idle';
    case 'ERROR':
      return 'error';
    case 'UNKNOWN':
      return 'unknown';
  }
}

const MOOD_CAPTION: Readonly<Record<PhantomMood, string>> = {
  idle: 'Waiting for a synthetic bundle',
  loading: 'Reading the bundle with the Verifier',
  pass: 'Verifier result: PASS',
  fail: 'Verifier result: FAIL',
  unverified: 'Verifier result: UNVERIFIED',
  rejected: 'Bundle refused',
  error: 'Bundle not read: no verdict',
  unknown: 'Result not trusted: no verdict',
};

export function PhantomCharacter({ mood, animate, candidateId }: { readonly mood: PhantomMood; readonly animate: boolean; readonly candidateId: string | null }) {
  const description = candidateId
    ? `The phantom: approved Dracula-style spectre. Candidate ${candidateId} (synthetic fixture). ${MOOD_CAPTION[mood]}.`
    : `The phantom: approved Dracula-style spectre. ${MOOD_CAPTION[mood]}.`;
  return (
    <figure className={`phantom phantom--${mood}${animate ? ' is-animated' : ''}`} data-mood={mood}>
      <div className="phantom__aura" aria-hidden="true" />
      <div className="phantom__mist" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <img className="phantom__image" src={phantomUrl} alt={description} width={1122} height={1402} draggable={false} decoding="async" />
      {mood === 'fail' || mood === 'unverified' || mood === 'rejected' || mood === 'error' ? (
        <span className={`phantom__mark phantom__mark--${mood}`} aria-hidden="true">
          <Icon name={mood === 'fail' ? 'cross' : mood === 'unverified' ? 'question' : mood === 'rejected' ? 'block' : 'alert'} size={28} />
        </span>
      ) : null}
      <figcaption className="phantom__caption">{MOOD_CAPTION[mood]}</figcaption>
    </figure>
  );
}

// The PASS artwork. Callers must render it only when mayShowPassArtwork(session) is true; it is also guarded here
// so that a wrong caller cannot show it for anything other than PASS. If the image cannot be loaded, the PASS seal
// (status text and shape) is shown instead.
export function VerificationPassCharacter({ status, animate }: { readonly status: DisplayStatus; readonly animate: boolean }) {
  const [failed, setFailed] = useState(false);
  if (status !== 'PASS') return null;
  if (failed) return <VerdictSeal status="PASS" />;
  return (
    <figure className={`verification-art${animate ? ' is-animated' : ''}`} data-testid="verification-pass-art" data-art-status="PASS">
      <div className="verification-art__glow" aria-hidden="true" />
      <img
        className="verification-art__image"
        src={verificationPassUrl}
        alt="Approved PASS artwork: wizard Jack-o'-lantern with a staff and a PASS banner. Shown because the Verifier reported PASS for this synthetic bundle."
        width={1122}
        height={1402}
        draggable={false}
        decoding="async"
        onError={() => setFailed(true)}
      />
    </figure>
  );
}

// The other four approved state characters (WP-5 HD-3), one per artwork key. 'pass' is not here: the PASS artwork has
// its own guarded component above. The FAIL original is 1024 × 1536; the others are 1122 × 1402; none is cropped.
interface StateArt {
  readonly status: Exclude<DisplayStatus, 'PASS' | 'ERROR' | 'UNKNOWN'>;
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
}

export const STATE_ART: Readonly<Record<Exclude<ArtworkKey, 'pass'>, StateArt>> = Object.freeze({
  fail: {
    status: 'FAIL',
    src: verificationFailUrl,
    width: 1024,
    height: 1536,
    alt: 'Approved FAIL artwork: a bandaged little monster in tears with a cross emblem and a FAIL banner. Shown because the Verifier reported FAIL for this synthetic bundle.',
  },
  unverified: {
    status: 'UNVERIFIED',
    src: verificationUnverifiedUrl,
    width: 1122,
    height: 1402,
    alt: 'Approved UNVERIFIED artwork: a puzzled skeleton with a magnifying glass and documents marked with question marks. Shown because the Verifier could not decide: evidence was insufficient.',
  },
  rejected: {
    status: 'REJECTED',
    src: verificationRejectedUrl,
    width: 1122,
    height: 1402,
    alt: 'Approved REJECTED artwork: a hooded reaper raising a hand in front of a chained gate. Shown because the bundle was refused before verification; no verdict exists.',
  },
  not_run: {
    status: 'NOT_RUN',
    src: verificationNotRunUrl,
    width: 1122,
    height: 1402,
    alt: 'Approved NOT RUN artwork: a sleepy crowned ghost holding an hourglass, with a crossed-out play sign. Shown because no bundle is loaded; the Verifier has not run.',
  },
});

export function VerificationStateCharacter({ artwork, animate }: { readonly artwork: Exclude<ArtworkKey, 'pass'>; readonly animate: boolean }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const art = STATE_ART[artwork];
  if (failedSrc === art.src) return <VerdictSeal status={art.status} />;
  return (
    <figure className={`verification-art verification-art--${artwork}${animate ? ' is-animated' : ''}`} data-testid="verification-state-art" data-art-status={art.status}>
      <div className="verification-art__glow" aria-hidden="true" />
      <img
        key={art.src}
        className="verification-art__image"
        src={art.src}
        alt={art.alt}
        width={art.width}
        height={art.height}
        draggable={false}
        decoding="async"
        onError={() => setFailedSrc(art.src)}
      />
    </figure>
  );
}

// Shown when there is no state character (ERROR, UNKNOWN) and when an image cannot be loaded: a seal with the status
// text and shape.
export function VerdictSeal({ status }: { readonly status: DisplayStatus }) {
  const p = presentationOf(status);
  return (
    <div className={`verdict-seal verdict-seal--${p.tone}`} data-status={status}>
      <svg className="verdict-seal__ring" viewBox="0 0 200 200" aria-hidden="true" focusable="false">
        <circle cx="100" cy="100" r="92" />
        <circle cx="100" cy="100" r="78" />
        <path d="M100 8v14M100 178v14M8 100h14M178 100h14M35 35l10 10M155 155l10 10M165 35l-10 10M45 155l-10 10" />
      </svg>
      <span className="verdict-seal__icon" aria-hidden="true">
        <Icon name={p.icon} size={56} />
      </span>
      <span className="verdict-seal__label">{p.label}</span>
    </div>
  );
}
