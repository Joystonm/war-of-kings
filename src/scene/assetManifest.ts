import type { PieceType } from '../game/types.ts';

export type AssetAvailability = 'ready' | 'generated-awaiting-download' | 'pending-generation' | 'not-generated';

/** Tripo3D rig + motion-retarget + animated export provenance for one piece class. */
export interface PieceRigSpec {
  /** Skeleton family bound by tripo_rig_model. */
  topology: 'biped' | 'quadruped';
  rigTaskId: string;
  /** Rigged model returned by the rig task (source for retargeting and the animated export). */
  riggedModelId: string;
  /** Motion presets retargeted onto the rig, in export order: preset → tripo_retarget_model task id. */
  clips: { preset: string; taskId: string }[];
  exportTaskId: string;
  exportId: string;
  idempotencyKey: string;
  /** File name returned by tripo_get_model_export. */
  sourceFile: string;
  bytes: number;
}

export interface PieceAssetSpec {
  type: PieceType;
  slug: string;
  /** Public URL of the animated, rigged Tripo3D GLB in public/assets/models/animated/. */
  file: string;
  /** True only when the GLB is physically present in public/ and verified to load. */
  available: boolean;
  status: AssetAvailability;
  /** World height the model is normalised to (board squares are 1 world unit). */
  targetHeight: number;
  /** Approximate footprint radius in world units (used for rings and spacing). */
  radius: number;
  /** Tripo3D provenance of the static model generation. Kept in sync with docs/ASSET_MANIFEST.md. */
  tripo?: {
    taskId: string;
    modelId?: string;
    exportTaskId?: string;
    exportId?: string;
    idempotencyKey: string;
  };
  /** Tripo3D provenance of the rig, retargeted clips and animated GLB export. */
  rig?: PieceRigSpec;
}

/**
 * Piece assets. The single generated GLB per class is reused for both armies:
 * White uses the original textures; Black is a runtime material variant of the
 * same geometry (see modelLoader.ts). Each GLB is the rigged model exported
 * from Tripo3D with its retargeted skeletal clips baked in; the clips are
 * scrubbed by `src/scene/pieceAnimator.ts` from the beat map in
 * `src/game/duelAnimation.ts`. Models that fail to load fall back to
 * clearly-labelled procedural stand-ins so the game stays playable.
 */
export const PIECE_ASSETS: Record<PieceType, PieceAssetSpec> = {
  p: {
    type: 'p',
    slug: 'pawn',
    file: '/assets/models/animated/pawn.glb',
    available: true,
    status: 'ready',
    targetHeight: 0.72,
    radius: 0.24,
    tripo: {
      taskId: '01a2a3d4-1d75-7495-898e-7aaf372ae00b',
      modelId: '01a2a3d5-2897-7d82-8a28-4a3414cc531e',
      exportTaskId: '01a2a3d6-6348-7f05-8b9a-4153d9cd1450',
      exportId: '01a2a3d6-cd1c-73ad-b99b-033791f87c9b',
      idempotencyKey: 'wok-pawn-test-v1',
    },
    rig: {
      topology: 'biped',
      rigTaskId: '01a2a695-ac41-7862-8313-81d28d4d5b04',
      riggedModelId: '01a2a696-0f78-709d-81e2-e8eb6ac10541',
      clips: [
        { preset: 'idle', taskId: '01a2a699-4408-7dba-ba6f-6a9f2bc9a3c4' },
        { preset: 'run', taskId: '01a2a6b1-e57a-7bbe-a75e-9d42eb253c54' },
        { preset: 'slash', taskId: '01a2a696-bb57-78eb-8599-4f2a0ecd5752' },
        { preset: 'box_01', taskId: '01a2a6b2-65ab-73e8-8c2a-2138f4baa98d' },
        { preset: 'hit_to_body_01', taskId: '01a2a6b2-9bcd-76ad-a826-d1fc8ca8ea12' },
        { preset: 'fall', taskId: '01a2a6b7-c55e-7bfb-821d-559eaa1b0091' },
        { preset: 'victory_celebration', taskId: '01a2a6b3-1a1b-7870-b74d-603b4d778abe' },
      ],
      exportTaskId: '01a2a74d-49c5-7a64-a2f3-b8dd4302e9c4',
      exportId: '01a2a74e-43f0-7d6b-a5cc-36aa87dbb2ec',
      idempotencyKey: 'wok-export-pawn-anims-final-v1',
      sourceFile: 'wok-pawn-anims-final.glb',
      bytes: 6922280,
    },
  },
  n: {
    type: 'n',
    slug: 'knight',
    file: '/assets/models/animated/knight.glb',
    available: true,
    status: 'ready',
    targetHeight: 0.92,
    radius: 0.36,
    tripo: {
      taskId: '01a2a3db-5c8c-7200-a388-b6c446ca46ee',
      modelId: '01a2a3dd-089f-745c-8fcf-44b7ce68934a',
      exportTaskId: '01a2a3e7-c717-78c8-8c75-066236720950',
      exportId: '01a2a3e7-f7cd-7327-bc57-7dd5e9ac3a37',
      idempotencyKey: 'wok-knight-v1',
    },
    // A biped rig contorts the horse (tripo_rig_model task 01a2a6bf-0c5b-75dc-af51-d83cc4a4836d was
    // rejected), so the mount is rigged as a quadruped and carries its quadruped walk cycle.
    rig: {
      topology: 'quadruped',
      rigTaskId: '01a2a6c3-3c92-7092-baf5-36e8db0e096a',
      riggedModelId: '01a2a6c3-d98e-78a9-b1d6-37e377cdfe40',
      clips: [{ preset: 'preset:quadruped:walk', taskId: '01a2a6c4-3a25-7107-84a0-14ea2a0c4639' }],
      exportTaskId: '01a2a6db-28e7-70fd-a5b6-1f72bb991173',
      exportId: '01a2a6db-a027-7953-b030-4e9aa6f3f209',
      idempotencyKey: 'wok-export-knightquad-walk-v1',
      sourceFile: 'wok-knight-quad-walk.glb',
      bytes: 6736400,
    },
  },
  k: {
    type: 'k',
    slug: 'king',
    file: '/assets/models/animated/king.glb',
    available: true,
    status: 'ready',
    targetHeight: 1.04,
    radius: 0.28,
    tripo: {
      taskId: '01a2a40b-2b9b-7922-8a84-50f474df09f2',
      modelId: '01a2a40d-36d3-797e-8081-5af1527f883f',
      exportTaskId: '01a2a43e-0543-7741-afce-095d585aecfb',
      exportId: '01a2a43e-2e75-7130-b26d-eebd8fcfd50a',
      idempotencyKey: 'wok-king-glb-v1',
    },
    rig: {
      topology: 'biped',
      rigTaskId: '01a2a745-3e06-7005-82fb-b80f87b3c0ec',
      riggedModelId: '01a2a745-80f8-72d0-b193-bbc08d811cb6',
      clips: [
        { preset: 'idle', taskId: '01a2a746-86e2-7bf8-bf25-084fbf90d1fd' },
        { preset: 'run', taskId: '01a2a747-59b7-7235-90be-247144d1ff84' },
        { preset: 'slash', taskId: '01a2a748-3217-7b63-9483-04f17a940b1b' },
        { preset: 'box_01', taskId: '01a2a748-acd3-7400-b691-606274c2bdcc' },
        { preset: 'hit_to_body_01', taskId: '01a2a749-c38a-7c46-ba7b-edb74307e8dc' },
        { preset: 'fall', taskId: '01a2a74a-4580-7ada-9b63-4ec0fdebba05' },
        { preset: 'victory_celebration', taskId: '01a2a74a-f853-70b1-a5ea-e3a4cc70107c' },
      ],
      exportTaskId: '01a2a74b-8fa8-73ac-b29e-ca030d6f52dc',
      exportId: '01a2a74b-e444-7ca9-8253-25f519d49e20',
      idempotencyKey: 'wok-export-king-anims-v1',
      sourceFile: 'wok-king-anims.glb',
      bytes: 7401700,
    },
  },
  q: {
    type: 'q',
    slug: 'queen',
    file: '/assets/models/animated/queen.glb',
    available: true,
    status: 'ready',
    targetHeight: 0.98,
    radius: 0.27,
    tripo: {
      taskId: '01a2a43e-a084-7893-bec4-7b28decc551c',
      modelId: '01a2a43f-8d5b-7bb2-b41b-e9513fdceb31',
      exportTaskId: '01a2a444-aab4-71a3-81ff-f98cfd86d77c',
      exportId: '01a2a445-3087-7249-8496-722b8f7756a8',
      idempotencyKey: 'wok-queen-glb-v1',
    },
    rig: {
      topology: 'biped',
      rigTaskId: '01a2a73d-826a-790c-a000-61a0dec5c49d',
      riggedModelId: '01a2a73e-1a2d-761b-b582-9fbf0b215104',
      clips: [
        { preset: 'idle', taskId: '01a2a73e-bc70-7acb-9363-dbe4159f98ab' },
        { preset: 'run', taskId: '01a2a73f-72c5-7772-9547-e7c482b3843a' },
        { preset: 'slash', taskId: '01a2a740-1819-7f16-b549-9fd40b6dd7f0' },
        { preset: 'box_01', taskId: '01a2a740-88d7-74a4-9970-328e2e7aa92d' },
        { preset: 'hit_to_body_01', taskId: '01a2a741-4a41-737a-b1fb-93936439a2bb' },
        { preset: 'fall', taskId: '01a2a741-e1a2-7665-827e-42645063ec6c' },
        { preset: 'victory_celebration', taskId: '01a2a742-90ee-7398-b615-dc553cd1792d' },
      ],
      exportTaskId: '01a2a743-94e4-791a-874b-29649782b913',
      exportId: '01a2a743-dc88-7252-8a6b-19bb43300cda',
      idempotencyKey: 'wok-export-queen-anims-v1',
      sourceFile: 'wok-queen-anims.glb',
      bytes: 861676,
    },
  },
  b: {
    type: 'b',
    slug: 'bishop',
    file: '/assets/models/animated/bishop.glb',
    available: true,
    status: 'ready',
    targetHeight: 0.88,
    radius: 0.25,
    tripo: {
      taskId: '01a2a446-297d-7d9a-8160-724b7a1e1c70',
      modelId: '01a2a448-2203-7ae0-b211-2592293f476d',
      exportTaskId: '01a2a448-7cc0-7693-b2ed-3979018b3423',
      exportId: '01a2a448-ccea-73a4-855f-8c2a593e547c',
      idempotencyKey: 'wok-bishop-glb-v1',
    },
    rig: {
      topology: 'biped',
      rigTaskId: '01a2a6de-01a5-7517-81c8-1b4d57d9bc34',
      riggedModelId: '01a2a6de-2a25-7095-89b6-c507458cff7d',
      clips: [
        { preset: 'idle', taskId: '01a2a6df-788a-71b1-b36b-9c9a89666ddd' },
        { preset: 'run', taskId: '01a2a6e0-03a2-75a2-8ab0-a21b7dd76e65' },
        { preset: 'cast_a_spell', taskId: '01a2a6e0-8cc4-77e2-aae3-c449df46c133' },
        { preset: 'box_01', taskId: '01a2a6e1-15fc-731f-bad2-50cd26263698' },
        { preset: 'hit_to_body_01', taskId: '01a2a6e1-97aa-7160-8834-cbc7ef6eff64' },
        { preset: 'fall', taskId: '01a2a6e2-4ed7-70b1-9c20-90b8fe5b6f19' },
        { preset: 'victory_celebration', taskId: '01a2a6e2-fc0c-7cdd-bff9-9d0142bf8c32' },
      ],
      exportTaskId: '01a2a6e3-92d5-7a45-b06f-992c28132e26',
      exportId: '01a2a6e3-d8f2-73f5-90f3-be1d3b3f7415',
      idempotencyKey: 'wok-export-bishop-anims-v1',
      sourceFile: 'wok-bishop-anims.glb',
      bytes: 859868,
    },
  },
  r: {
    type: 'r',
    slug: 'rook',
    file: '/assets/models/animated/rook.glb',
    available: true,
    status: 'ready',
    targetHeight: 0.9,
    radius: 0.29,
    tripo: {
      taskId: '01a2a449-c352-7b36-9fb5-cdf812c7e1a1',
      modelId: '01a2a44a-78a4-7a6e-ad7c-38bc2a36654c',
      exportTaskId: '01a2a44b-40d4-7093-9e6d-b7b6af4f728b',
      exportId: '01a2a44b-5d3e-7bb9-8c76-036f066d2910',
      idempotencyKey: 'wok-rook-glb-v1',
    },
    rig: {
      topology: 'biped',
      rigTaskId: '01a2a6e6-1797-7947-ba54-ec7f3c88761c',
      riggedModelId: '01a2a6e6-3635-731c-956e-862de9b52586',
      clips: [
        { preset: 'idle', taskId: '01a2a6e7-dff4-7b03-93df-e4a7cecdb151' },
        { preset: 'run', taskId: '01a2a6e8-8cd2-72e3-b586-0886a2a50933' },
        { preset: 'slash', taskId: '01a2a6e9-5789-7a18-90b8-685f91da3a3f' },
        { preset: 'box_01', taskId: '01a2a6ea-02d0-77cc-9ad8-c1fb38d1c5b0' },
        { preset: 'hit_to_body_01', taskId: '01a2a6ea-dff1-7236-a321-5f4053551802' },
        { preset: 'fall', taskId: '01a2a6eb-80d1-79f7-85fd-fe6206d9ed34' },
        { preset: 'victory_celebration', taskId: '01a2a6ec-1a14-7ad9-a3a9-3fd4caa453f9' },
      ],
      exportTaskId: '01a2a73b-c146-7d13-b7d4-f2717f9b89c8',
      exportId: '01a2a73c-63bd-71fc-abcc-e1ffc88ca4c2',
      idempotencyKey: 'wok-export-rook-anims-v1',
      sourceFile: 'wok-rook-anims.glb',
      bytes: 857536,
    },
  },
};

export const PIECE_ORDER: PieceType[] = ['p', 'n', 'b', 'r', 'q', 'k'];

export const IMAGE_ASSETS = {
  keyArt: '/assets/images/key-art.jpg',
} as const;
