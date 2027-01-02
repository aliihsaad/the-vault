export type SkillGuideTone = 'ok' | 'update' | 'fail' | 'unknown';

/** How Client setup shows a guide, and what it offers to do with it. */
export function describeSkillState(state: SkillState | undefined): {
  badge: string;
  tone: SkillGuideTone;
  install: string | null;
  canRemove: boolean;
} {
  switch (state) {
    case 'missing':
      return { badge: 'not installed', tone: 'fail', install: 'Install guide', canRemove: false };
    case 'outdated':
      return { badge: 'update available', tone: 'update', install: 'Update guide', canRemove: true };
    case 'current':
      return { badge: 'installed', tone: 'ok', install: null, canRemove: true };
    default:
      return { badge: 'checking...', tone: 'unknown', install: null, canRemove: false };
  }
}
