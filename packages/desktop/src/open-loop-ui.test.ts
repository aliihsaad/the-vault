import { describe, expect, it } from 'vitest';

import {
  buildLoopControlModel,
  buildOpenLoopFocusList,
  describeGate,
  describeLoopSource,
  describeOpenLoopSignals,
  getOpenLoopPressure,
  getOpenLoopNextAction,
  getOpenLoopStaleness,
} from './open-loop-ui.js';

function loop(overrides: Partial<VaultOpenLoop>): VaultOpenLoop {
  return {
    kind: 'memory',
    reason: 'next_steps',
    state: 'active',
    version: null,
    snoozedUntil: null,
    itemUid: overrides.itemUid || 'vm_test',
    title: overrides.title || 'Open loop',
    project: overrides.project || 'the-vault',
    memoryType: overrides.memoryType || 'session',
    subject: overrides.subject || 'test',
    summary: overrides.summary || 'summary',
    priority: overrides.priority || 'high',
    routineType: overrides.routineType ?? 'implementation',
    tags: overrides.tags || [],
    nextSteps: overrides.nextSteps || ['Do the next thing'],
    lastUpdated: overrides.lastUpdated || new Date().toISOString(),
    lastAccessedAt: overrides.lastAccessedAt || null,
    daysOpen: overrides.daysOpen ?? 0,
    score: overrides.score ?? 10,
    bucket: overrides.bucket || 'medium',
    recentlyReferenced: overrides.recentlyReferenced || false,
  };
}

function dedicatedLoop(overrides: Partial<VaultOpenLoop> = {}): VaultOpenLoop {
  return {
    ...loop({ itemUid: 'vl_test', nextSteps: ['Call the bank'], ...overrides }),
    kind: 'dedicated',
    reason: 'commitment',
    state: 'open',
    version: 4,
    memoryType: null,
    routineType: null,
  };
}

describe('open loop UI helpers', () => {
  it('turns passive age into explicit staleness labels', () => {
    expect(getOpenLoopStaleness(0)).toMatchObject({ tone: 'fresh', label: 'Today' });
    expect(getOpenLoopStaleness(3)).toMatchObject({ tone: 'watch', label: '3d' });
    expect(getOpenLoopStaleness(9)).toMatchObject({ tone: 'stale', label: 'Stale 9d' });
    expect(getOpenLoopStaleness(17)).toMatchObject({ tone: 'critical', label: 'Stale 17d' });
  });

  it('explains why a row is important with routine, staleness, score, and recent reference signals', () => {
    expect(describeOpenLoopSignals(loop({
      routineType: 'debugging',
      daysOpen: 18,
      score: 52,
      recentlyReferenced: true,
    }))).toBe('debugging - stale 18d - score 52 - recently referenced');
  });

  it('selects a short today focus list from highest-scoring high priority loops', () => {
    const loops = [
      loop({ itemUid: 'low', bucket: 'low', score: 99, daysOpen: 30 }),
      loop({ itemUid: 'second', bucket: 'high', score: 40, daysOpen: 18 }),
      loop({ itemUid: 'first', bucket: 'high', score: 55, daysOpen: 4 }),
      loop({ itemUid: 'third', bucket: 'high', score: 40, daysOpen: 21 }),
      loop({ itemUid: 'medium', bucket: 'medium', score: 60, daysOpen: 10 }),
    ];

    expect(buildOpenLoopFocusList(loops, 3).map((item) => item.itemUid)).toEqual(['first', 'third', 'second']);
  });

  it('uses a fallback command for stagnant debugging loops without next steps', () => {
    expect(getOpenLoopNextAction(loop({ routineType: 'debugging', nextSteps: [] }))).toBe('Reproduce or resolve this debugging thread');
    expect(getOpenLoopNextAction(loop({ nextSteps: ['Write implementation plan'] }))).toBe('Write implementation plan');
  });

  it('scores stale high-priority loops as stronger pressure signals', () => {
    expect(getOpenLoopPressure(loop({ bucket: 'low', daysOpen: 0, score: 4 }))).toBeLessThan(35);
    expect(getOpenLoopPressure(loop({ bucket: 'high', daysOpen: 16, score: 42 }))).toBe(100);
  });

  it('offers no one-click close or snooze for a dedicated loop, and says how it is closed', () => {
    expect(describeLoopSource(loop({}))).toEqual({ label: 'session', closesInOneClick: true, note: null });

    const dedicated = describeLoopSource(dedicatedLoop());
    expect(dedicated).toMatchObject({ label: 'dedicated', closesInOneClick: false });
    expect(dedicated.note).toContain('evidence');
    expect(dedicated.note).toContain('vl_test');
  });

  it('says that an open debugging entry may simply be a finished fix', () => {
    const debugging = { ...loop({ routineType: 'debugging', nextSteps: [] }), reason: 'debugging' as const };
    expect(describeLoopSource(debugging)).toMatchObject({ closesInOneClick: true });
    expect(describeLoopSource(debugging).note).toContain('finished');
  });

  it('shows a dedicated loop next to memories without calling it general work', () => {
    const model = buildLoopControlModel([loop({}), dedicatedLoop()], {
      project: 'all', bucket: 'all', routine: 'all', tag: 'all',
    });
    expect(model.visible).toHaveLength(2);
    expect(describeOpenLoopSignals(dedicatedLoop({ score: 10 }))).toBe('dedicated - fresh - score 10');
  });

  it('says what the gate really does for the projects on screen', () => {
    const projects = [
      { name: 'Shop', lifecycleState: 'gate_active' as const },
      { name: 'Blog', lifecycleState: 'shadow' as const },
      { name: 'Old', lifecycleState: null },
    ];

    expect(describeGate(projects, 'Shop')).toBe('The project gate is on in Shop: new tasks there are refused while a dedicated loop holds it.');
    expect(describeGate(projects, 'Blog')).toBe('The project gate is off in Blog: open loops do not block new tasks there.');
    expect(describeGate(projects, 'all')).toBe('The project gate is on in Shop: new tasks there are refused while a dedicated loop holds it.');
    expect(describeGate(projects.slice(1), 'all')).toBe('The project gate is off in every project: open loops do not block new tasks.');
  });

  it('builds a filtered control-board model with counts and selected-loop fallback', () => {
    const loops = [
      loop({ itemUid: 'selected-out', project: 'alpha', bucket: 'medium', routineType: 'planning', tags: ['roadmap'], score: 90 }),
      loop({ itemUid: 'match-1', project: 'beta', bucket: 'high', routineType: 'debugging', tags: ['bug'], daysOpen: 9, score: 60 }),
      loop({ itemUid: 'match-2', project: 'beta', bucket: 'high', routineType: 'debugging', tags: ['bug', 'release'], daysOpen: 14, score: 44 }),
      loop({ itemUid: 'other', project: 'beta', bucket: 'low', routineType: 'review', tags: ['bug'], score: 80 }),
    ];

    const model = buildLoopControlModel(loops, {
      project: 'beta',
      bucket: 'high',
      routine: 'debugging',
      tag: 'bug',
      selectedItemUid: 'selected-out',
    });

    expect(model.metrics).toMatchObject({
      total: 4,
      visible: 2,
      high: 2,
      stale: 2,
      critical: 1,
      projectCount: 2,
    });
    expect(model.visible.map((item) => item.loop.itemUid)).toEqual(['match-1', 'match-2']);
    expect(model.selected?.loop.itemUid).toBe('match-1');
    expect(model.projects).toEqual(['alpha', 'beta']);
    expect(model.tags).toEqual(['bug', 'release', 'roadmap']);
  });
});
