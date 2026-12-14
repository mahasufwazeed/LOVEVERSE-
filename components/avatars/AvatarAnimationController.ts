import { pairedActions, partnerPose } from './PartnerMotion';
import * as THREE from 'three';
import { CoupleInteraction, CharacterState, InteractionPhase } from '../../types';
import { AvatarParts } from './AvatarRenderer';
import { KinematicsEngine } from './KinematicsEngine';
import { AnimationStateMachine } from './AnimationStateMachine';
import { FurnitureAnchorManager, FurnitureAnchorPair } from './FurnitureAnchorManager';
import { FacialExpressionController } from './FacialExpressionController';
import { ProjectileHearts3D } from '../world/ProjectileHearts3D';
import { RoomObject } from '../../types/room';

export class AvatarAnimationController {
  private userParts: AvatarParts;
  private partnerParts: AvatarParts;
  private stateMachine: AnimationStateMachine;

  // Controllers
  private userExprController?: FacialExpressionController;
  private partnerExprController?: FacialExpressionController;
  private projectileSystem?: ProjectileHearts3D;

  // Resting Coordinates
  private readonly USER_DEFAULT_REST = new THREE.Vector3(-0.75, 0, 0.2);
  private readonly PARTNER_DEFAULT_REST = new THREE.Vector3(0.75, 0, 0.2);

  private userRestPos = new THREE.Vector3(-0.75, 0, 0.2);
  private partnerRestPos = new THREE.Vector3(0.75, 0, 0.2);

  // Dynamic Anchors
  private currentAnchors: FurnitureAnchorPair;
  private roomObjects: RoomObject[] = [];

  // Internal Tracking
  private currentInteraction: CoupleInteraction = 'idle';
  private walkTime: number = 0;
  private heartFired: boolean = false;

  constructor(user: AvatarParts, partner: AvatarParts, roomObjects: RoomObject[] = []) {
    this.userParts = user;
    this.partnerParts = partner;
    this.roomObjects = roomObjects;
    this.stateMachine = new AnimationStateMachine();

    this.currentAnchors = FurnitureAnchorManager.getInteractionAnchors('idle', roomObjects);
    this.resetToIdle();
  }

  public setFacialControllers(
    userExpr: FacialExpressionController,
    partnerExpr: FacialExpressionController
  ) {
    this.userExprController = userExpr;
    this.partnerExprController = partnerExpr;
  }

  public setProjectileSystem(system: ProjectileHearts3D) {
    this.projectileSystem = system;
  }

  public setRoomObjects(objects: RoomObject[]) {
    this.roomObjects = objects;
  }

  public setInteraction(interaction: CoupleInteraction, startTimestamp?: number) {
    this.currentInteraction = interaction;
    this.stateMachine.startInteraction(interaction, startTimestamp);
    this.currentAnchors = FurnitureAnchorManager.getInteractionAnchors(interaction, this.roomObjects);
    this.walkTime = 0;
    this.heartFired = false;

    if (this.userExprController && this.partnerExprController) {
      if (interaction === 'kiss' || interaction === 'forehead_kiss') {
        this.userExprController.setExpression('loving');
        this.partnerExprController.setExpression('blushing');
      } else if (interaction === 'dance' || interaction === 'flying_hearts') {
        this.userExprController.setExpression('excited');
        this.partnerExprController.setExpression('laughing');
      } else if (interaction === 'sleep_beside') {
        this.userExprController.setExpression('loving');
        this.partnerExprController.setExpression('loving');
      }
    }
  }

  public getInteraction(): CoupleInteraction {
    return this.stateMachine.getInteraction();
  }

  public getPhase(): InteractionPhase {
    return this.stateMachine.getPhase();
  }

  public getUserState(): CharacterState {
    return this.stateMachine.getState();
  }

  public getPartnerState(): CharacterState {
    return this.stateMachine.getState();
  }

  public cancel() {
    this.stateMachine.cancel();
    this.currentInteraction = 'idle';
  }

  /**
   * Main per-frame update loop executing state machine and physical kinematics
   */
  public update(delta: number, elapsedTime: number) {
    const { phase, state, phaseProgress } = this.stateMachine.update(delta);

    // Update facial procedural blinking
    if (this.userExprController) this.userExprController.update(delta);
    if (this.partnerExprController) this.partnerExprController.update(delta);

    const uGroup = this.userParts.group;
    const pGroup = this.partnerParts.group;
    const inter = this.currentInteraction;
    const anchors = this.currentAnchors;

    // Reset eye closure unless explicitly in intimate phase
    if (this.userExprController) this.userExprController.setEyesClosed(false);
    if (this.partnerExprController) this.partnerExprController.setEyesClosed(false);

    if (phase !== 'IDLE' && pairedActions.has(inter)) {
      const closed = partnerPose(this.userParts, 1, inter, phase, phaseProgress, elapsedTime);
      partnerPose(this.partnerParts, -1, inter, phase, phaseProgress, elapsedTime);
      this.userExprController?.setEyesClosed(closed);
      this.partnerExprController?.setEyesClosed(closed);
      return;
    }
    for (const [index, parts] of [this.userParts, this.partnerParts].entries()) {
      const fade = 1 - Math.exp(-delta * 12);
      parts.head.position.lerp(new THREE.Vector3(0, 1.38, 0), fade);
      parts.hair.rotation.z *= 1 - fade;
      parts.head.rotation.y *= 1 - fade;
      for (const side of ['left', 'right'] as const) {
        parts.elbows[side].rotation.set(-0.19, 0, 0);
        parts.knees[side].rotation.set(0, 0, 0);
      }
      if (phase === 'IDLE') {
        const breath = Math.sin(elapsedTime * 2.1 + index);
        parts.torso.scale.y = 1 + 0.015 * breath;
        parts.torso.rotation.set(0, breath * 0.033, 0);
        parts.head.rotation.y = (index ? -1 : 1) * (0.21 + 0.16 * Math.sin(elapsedTime * 0.81 + index));
      }
    }

    // Keep the pelvis at cushion height and articulate the lower legs independently.
    if (
      (phase === 'ACTION' || phase === 'REACTION') &&
      (inter === 'sit_together' || inter === 'cuddle' || inter === 'sleep_beside')
    ) {
      const amount =
        phase === 'ACTION'
          ? THREE.MathUtils.smootherstep(phaseProgress, 0, 0.22)
          : 1 - THREE.MathUtils.smootherstep(phaseProgress, 0, 1);
      const sleep = inter === 'sleep_beside';
      const cuddle = inter === 'cuddle';
      for (const [i, p] of [this.userParts, this.partnerParts].entries()) {
        const side = i === 0 ? 1 : -1;
        p.group.rotation.order = 'YXZ';
        p.group.rotation.set(
          sleep ? -Math.PI * 0.5 * amount : 0,
          i === 0 ? anchors.userRotationY : anchors.partnerRotationY,
          cuddle ? -side * 0.048 * amount : 0
        );
        const floorOffset = sleep ? anchors.elevationY + 0.385 : anchors.elevationY - 0.56;
        p.group.position.y = (floorOffset + 0.006 * Math.sin(elapsedTime * 2)) * amount;
        p.head.rotation.set(0, cuddle ? side * 0.23 * amount : 0, -side * 0.12 * amount);
        for (const k of ['left', 'right'] as const) {
          p.legs[k].rotation.x = sleep ? 0 : -1.52 * amount;
          p.knees[k].rotation.x = sleep ? 0 : 1.52 * amount;
          p.arms[k].rotation.set(-0.29 * amount, 0, k === 'left' ? -0.14 : 0.14);
          p.elbows[k].rotation.x = -0.19 - 0.82 * amount;
        }
      }
      if (cuddle) {
        pGroup.position.z = anchors.partnerTarget.z - 0.08 * amount;
        this.partnerParts.arms.left.rotation.set(0.27 * amount, 0, -1.46 * amount);
        this.partnerParts.elbows.left.rotation.x = -0.29 * amount;
      }
      this.userExprController?.setEyesClosed(sleep && amount > 0.7);
      this.partnerExprController?.setEyesClosed(sleep && amount > 0.7);
      return;
    }

    switch (phase) {
      case 'TURNING': {
        // Step 1: Smoothly orient avatars towards target anchors or partner
        const targetUserAngle = KinematicsEngine.getAngleToTarget(uGroup.position, anchors.userTarget);
        const targetPartnerAngle = KinematicsEngine.getAngleToTarget(
          pGroup.position,
          anchors.partnerTarget
        );

        uGroup.rotation.y = KinematicsEngine.rotateTowardAngle(
          uGroup.rotation.y,
          targetUserAngle,
          0.18
        );
        pGroup.rotation.y = KinematicsEngine.rotateTowardAngle(
          pGroup.rotation.y,
          targetPartnerAngle,
          0.18
        );

        // Gentle turn weight shift
        KinematicsEngine.applyLivingIdle(this.userParts, elapsedTime, 0);
        KinematicsEngine.applyLivingIdle(this.partnerParts, elapsedTime, 0.5);
        break;
      }

      case 'APPROACHING': {
        // Step 2: Walk naturally towards interaction anchor positions
        this.walkTime += delta;
        const ease = KinematicsEngine.easeInOut(phaseProgress);

        // Root motion translation
        uGroup.position.x = THREE.MathUtils.lerp(this.userRestPos.x, anchors.userTarget.x, ease);
        uGroup.position.z = THREE.MathUtils.lerp(this.userRestPos.z, anchors.userTarget.z, ease);

        pGroup.position.x = THREE.MathUtils.lerp(this.partnerRestPos.x, anchors.partnerTarget.x, ease);
        pGroup.position.z = THREE.MathUtils.lerp(this.partnerRestPos.z, anchors.partnerTarget.z, ease);

        // Natural walking kinematics (leg swinging, arm balancing, hip bobs)
        KinematicsEngine.applyWalkingGait(this.userParts, this.walkTime, 1.0);
        KinematicsEngine.applyWalkingGait(this.partnerParts, this.walkTime, 1.0);

        // Keep eyes on partner during approach
        KinematicsEngine.applyLookAtTarget(this.userParts, pGroup.position);
        KinematicsEngine.applyLookAtTarget(this.partnerParts, uGroup.position);
        break;
      }

      case 'ALIGNING': {
        // Step 3: Decelerate smoothly, align stances, and establish intimate eye contact
        const ease = KinematicsEngine.easeOut(phaseProgress);

        uGroup.position.x = THREE.MathUtils.lerp(uGroup.position.x, anchors.userTarget.x, 0.2);
        uGroup.position.z = THREE.MathUtils.lerp(uGroup.position.z, anchors.userTarget.z, 0.2);

        pGroup.position.x = THREE.MathUtils.lerp(pGroup.position.x, anchors.partnerTarget.x, 0.2);
        pGroup.position.z = THREE.MathUtils.lerp(pGroup.position.z, anchors.partnerTarget.z, 0.2);

        uGroup.rotation.y = KinematicsEngine.rotateTowardAngle(
          uGroup.rotation.y,
          anchors.userRotationY,
          0.16
        );
        pGroup.rotation.y = KinematicsEngine.rotateTowardAngle(
          pGroup.rotation.y,
          anchors.partnerRotationY,
          0.16
        );

        // Soften limbs into resting alignment
        this.resetLimbsToNeutral(this.userParts, 0.2);
        this.resetLimbsToNeutral(this.partnerParts, 0.2);

        // Look directly at each other's eyes
        KinematicsEngine.applyLookAtTarget(this.userParts, pGroup.position);
        KinematicsEngine.applyLookAtTarget(this.partnerParts, uGroup.position);
        break;
      }

      case 'ACTION': {
        // Step 4: Execute coordinated, physically believable couple interactions
        this.executeInteractionPhase(inter, phaseProgress, elapsedTime);
        break;
      }

      case 'REACTION': {
        // Step 5: Emotional payoff reaction (warm smile, blush, soft gaze, gentle release)
        this.executeReactionPhase(inter, phaseProgress, elapsedTime);
        break;
      }

      case 'RETURNING': {
        // Step 6: Step backward smoothly with walking gait back to rest positions
        this.walkTime += delta;
        const ease = KinematicsEngine.easeInOut(phaseProgress);

        uGroup.position.x = THREE.MathUtils.lerp(anchors.userTarget.x, this.userRestPos.x, ease);
        uGroup.position.z = THREE.MathUtils.lerp(anchors.userTarget.z, this.userRestPos.z, ease);
        uGroup.position.y = THREE.MathUtils.lerp(anchors.elevationY || 0, 0, ease);

        pGroup.position.x = THREE.MathUtils.lerp(anchors.partnerTarget.x, this.partnerRestPos.x, ease);
        pGroup.position.z = THREE.MathUtils.lerp(anchors.partnerTarget.z, this.partnerRestPos.z, ease);
        pGroup.position.y = THREE.MathUtils.lerp(anchors.elevationY || 0, 0, ease);

        uGroup.rotation.y = KinematicsEngine.rotateTowardAngle(uGroup.rotation.y, 0.3, 0.1);
        pGroup.rotation.y = KinematicsEngine.rotateTowardAngle(pGroup.rotation.y, -0.3, 0.1);
        uGroup.rotation.x = THREE.MathUtils.lerp(uGroup.rotation.x, 0, 0.15);
        pGroup.rotation.x = THREE.MathUtils.lerp(pGroup.rotation.x, 0, 0.15);

        KinematicsEngine.applyWalkingGait(this.userParts, this.walkTime, 0.7);
        KinematicsEngine.applyWalkingGait(this.partnerParts, this.walkTime, 0.7);
        break;
      }

      case 'IDLE':
      default: {
        // Living Idle: Gentle breathing, natural micro weight-shifts, posture relaxation
        uGroup.position.x = THREE.MathUtils.lerp(uGroup.position.x, this.userRestPos.x, 0.08);
        pGroup.position.x = THREE.MathUtils.lerp(pGroup.position.x, this.partnerRestPos.x, 0.08);
        uGroup.position.z = THREE.MathUtils.lerp(uGroup.position.z, this.userRestPos.z, 0.08);
        pGroup.position.z = THREE.MathUtils.lerp(pGroup.position.z, this.partnerRestPos.z, 0.08);
        uGroup.position.y = THREE.MathUtils.lerp(uGroup.position.y, 0, 0.08);
        pGroup.position.y = THREE.MathUtils.lerp(pGroup.position.y, 0, 0.08);

        uGroup.rotation.x = THREE.MathUtils.lerp(uGroup.rotation.x, 0, 0.08);
        pGroup.rotation.x = THREE.MathUtils.lerp(pGroup.rotation.x, 0, 0.08);
        uGroup.rotation.y = THREE.MathUtils.lerp(uGroup.rotation.y, 0.3, 0.08);
        pGroup.rotation.y = THREE.MathUtils.lerp(pGroup.rotation.y, -0.3, 0.08);

        KinematicsEngine.applyLivingIdle(this.userParts, elapsedTime, 0);
        KinematicsEngine.applyLivingIdle(this.partnerParts, elapsedTime, 0.65);
        break;
      }
    }
  }

  /**
   * One-shot gestures that use the projectile system
   */
  private executeInteractionPhase(inter: CoupleInteraction, progress: number, t: number) {
    const uParts = this.userParts;
    const pParts = this.partnerParts;
    const uGroup = uParts.group;
    const pGroup = pParts.group;

    switch (inter) {
      case 'blow_kiss': {
        // Initiator blows kiss; 3D heart projectile travels along Bezier curve to partner
        const blowCycle = Math.sin(progress * Math.PI);
        uParts.arms.right.rotation.set(-1.55 * blowCycle, -0.2, -0.35 * blowCycle);

        // Launch 3D flying heart projectile once at peak
        if (!this.heartFired && progress > 0.4 && this.projectileSystem) {
          const startPos = new THREE.Vector3()
            .copy(uGroup.position)
            .add(new THREE.Vector3(0.12, 1.35, 0.25));
          const targetPos = new THREE.Vector3()
            .copy(pGroup.position)
            .add(new THREE.Vector3(0, 1.3, 0.15));
          this.projectileSystem.launchHeart(startPos, targetPos, 1.2);
          this.heartFired = true;
        }

        // Partner receives kiss: hand placed warmly on heart and smiles
        pParts.arms.right.rotation.set(-1.1, 0, 0.45);
        break;
      }

      case 'flying_hearts': {
        // Dual affectionate celebratory gesture
        const wave = Math.sin(t * 3.8) * 0.25;
        uParts.arms.left.rotation.set(-1.25, 0, 0.65 + wave);
        uParts.arms.right.rotation.set(-1.25, 0, -0.65 - wave);
        pParts.arms.left.rotation.set(-1.25, 0, 0.65 - wave);
        pParts.arms.right.rotation.set(-1.25, 0, -0.65 + wave);
        break;
      }

      default:
        break;
    }
  }

  /**
   * Emotional reaction and release phase
   */
  private executeReactionPhase(inter: CoupleInteraction, progress: number, t: number) {
    const ease = KinematicsEngine.easeOut(progress);

    // Gently ease arms back toward resting position
    this.resetLimbsToNeutral(this.userParts, 0.1);
    this.resetLimbsToNeutral(this.partnerParts, 0.1);

    // Sweet lingering smile and eye contact
    KinematicsEngine.applyLookAtTarget(this.userParts, this.partnerParts.group.position);
    KinematicsEngine.applyLookAtTarget(this.partnerParts, this.userParts.group.position);

    if (this.userExprController && this.partnerExprController) {
      if (inter === 'kiss' || inter === 'hug' || inter === 'forehead_kiss') {
        this.userExprController.setExpression('blushing');
        this.partnerExprController.setExpression('loving');
      }
    }
  }

  private resetLimbsToNeutral(parts: AvatarParts, rate: number = 0.12) {
    parts.arms.left.rotation.x = THREE.MathUtils.lerp(parts.arms.left.rotation.x, 0, rate);
    parts.arms.left.rotation.y = THREE.MathUtils.lerp(parts.arms.left.rotation.y, 0, rate);
    parts.arms.left.rotation.z = THREE.MathUtils.lerp(parts.arms.left.rotation.z, -0.06, rate);

    parts.arms.right.rotation.x = THREE.MathUtils.lerp(parts.arms.right.rotation.x, 0, rate);
    parts.arms.right.rotation.y = THREE.MathUtils.lerp(parts.arms.right.rotation.y, 0, rate);
    parts.arms.right.rotation.z = THREE.MathUtils.lerp(parts.arms.right.rotation.z, 0.06, rate);

    parts.legs.left.rotation.x = THREE.MathUtils.lerp(parts.legs.left.rotation.x, 0, rate);
    parts.legs.right.rotation.x = THREE.MathUtils.lerp(parts.legs.right.rotation.x, 0, rate);

    parts.head.rotation.x = THREE.MathUtils.lerp(parts.head.rotation.x, 0, rate);
    parts.head.rotation.y = THREE.MathUtils.lerp(parts.head.rotation.y, 0, rate);
    parts.head.rotation.z = THREE.MathUtils.lerp(parts.head.rotation.z, 0, rate);
  }

  private resetToIdle() {
    this.userParts.group.position.copy(this.USER_DEFAULT_REST);
    this.partnerParts.group.position.copy(this.PARTNER_DEFAULT_REST);
    this.userParts.group.rotation.set(0, 0.3, 0);
    this.partnerParts.group.rotation.set(0, -0.3, 0);
  }
}
