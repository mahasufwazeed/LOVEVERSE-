import { Vector3 } from 'three';
import { createBitmojiAvatar, AvatarParts } from '../components/avatars/AvatarRenderer';
import { partnerPose } from '../components/avatars/PartnerMotion';
import type { CoupleInteraction, AvatarConfig } from '../types';

const config: AvatarConfig = {
  skinColor: '#FDDFB2',
  hairStyle: 'short',
  hairColor: '#372523',
  eyeColor: '#352418',
  shirtColor: '#345566',
  pantsColor: '#594950',
  expression: 'happy',
};

function palm(p: AvatarParts, side: 'left' | 'right') {
  return p.elbows[side].localToWorld(new Vector3(0, -0.255, 0));
}

function pose(action: CoupleInteraction, f: number) {
  const pair = [createBitmojiAvatar(config), createBitmojiAvatar(config)];
  pair.forEach((p, i) => partnerPose(p, i ? -1 : 1, action, 'ACTION', f, 2));
  return pair;
}
it('connects both palms throughout the dance turn', () => {
  for (const f of [0.27, 0.35, 0.5, 0.75, 0.98]) {
    const [a, b] = pose('dance', f);
    expect(palm(a, 'left').distanceTo(palm(b, 'right'))).toBeLessThan(0.015);
    expect(palm(a, 'right').distanceTo(palm(b, 'left'))).toBeLessThan(0.015);
  }
});
it('reaches the same handhold from opposite sides', () => {
  const [a, b] = pose('hold_hands', 0.5);
  expect(palm(a, 'right').distanceTo(palm(b, 'left'))).toBeLessThan(0.01);
});
it('offsets heads in an embrace', () => {
  const [a, b] = pose('hug', 0.5);
  const center = (p: AvatarParts) => p.head.getWorldPosition(new Vector3());
  expect(center(a).distanceTo(center(b))).toBeGreaterThan(0.57);
});
