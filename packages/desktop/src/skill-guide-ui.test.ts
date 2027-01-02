import { expect, it } from 'vitest';
import { describeSkillState } from './skill-guide-ui.js';

it('says that an installed guide has an update, and offers it before removing', () => {
  expect(describeSkillState('missing')).toMatchObject({ badge: 'not installed', tone: 'fail', install: 'Install guide', canRemove: false });
  expect(describeSkillState('outdated')).toMatchObject({ badge: 'update available', tone: 'update', install: 'Update guide', canRemove: true });
  expect(describeSkillState('current')).toMatchObject({ badge: 'installed', tone: 'ok', install: null, canRemove: true });
  expect(describeSkillState(undefined)).toMatchObject({ badge: 'checking...', tone: 'unknown', install: null, canRemove: false });
});
