import { join, resolve } from 'path';
import { describe, expect, it } from 'vitest';
import { moveIntoDirTarget } from '../src/main/pathPolicy';

const root = resolve('/work');

describe('moveIntoDirTarget', () => {
  it('moves a file into another folder under its own name', () => {
    expect(moveIntoDirTarget(join(root, 'a', 'x.md'), join(root, 'b'))).toEqual({ target: join(root, 'b', 'x.md') });
  });
  it('refuses a drop on the folder it is already in', () => {
    expect(moveIntoDirTarget(join(root, 'a', 'x.md'), join(root, 'a'))).toEqual({ refused: 'same' });
  });
  it('refuses a folder dropped on itself or its own subfolder', () => {
    expect(moveIntoDirTarget(join(root, 'a'), join(root, 'a'))).toEqual({ refused: 'into-self' });
    expect(moveIntoDirTarget(join(root, 'a'), join(root, 'a', 'sub'))).toEqual({ refused: 'into-self' });
  });
  it('allows a folder into a sibling whose name starts the same', () => {
    expect(moveIntoDirTarget(join(root, 'a'), join(root, 'ab'))).toEqual({ target: join(root, 'ab', 'a') });
  });
});
