import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-motion');
  document.documentElement.removeAttribute('data-contrast');
  document.documentElement.removeAttribute('data-density');
});
