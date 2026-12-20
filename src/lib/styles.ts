export type MonocolorStyleId = 'clay' | 'slate' | 'ghost';

export interface MonocolorStylePreset {
  id: MonocolorStyleId;
  label: string;
  optionTag: string;
  tagline: string;
  description: string;
  swatches: {
    backdrop: string;
    muscle: string;
    bone: string;
  };
  scene: {
    backdropCss: string;
    canvasBgHex: string;
    floorShadowOpacity: number;
  };
  defaultMuscleOpacity: number;
  materials: {
    muscle: {
      color: string;
      roughness: number;
      metalness: number;
      clearcoat?: number;
      clearcoatRoughness?: number;
      sheen?: number;
      sheenColor?: string;
      emissive?: string;
      emissiveIntensity?: number;
      ghostMode?: boolean;
    };
    bone: {
      color: string;
      roughness: number;
      metalness: number;
    };
    joint: {
      color: string;
      roughness: number;
      metalness: number;
    };
  };
  lighting: {
    hemiSky: string;
    hemiGround: string;
    hemiIntensity: number;
    keyColor: string;
    keyIntensity: number;
    fillColor: string;
    fillIntensity: number;
    rimColor: string;
    rimIntensity: number;
    envIntensity: number;
  };
}

export const MONOCOLOR_STYLES: MonocolorStylePreset[] = [
  {
    id: 'clay',
    optionTag: 'Option A',
    label: 'Warm Studio Clay',
    tagline: 'Editorial terracotta-alabaster sculpture',
    description:
      'Matte warm clay muscles (#d8c1b4) with soft warm studio lighting that fade cleanly to reveal lighter ivory bones (#f1eadf).',
    swatches: {
      backdrop: '#f5f1eb',
      muscle: '#d8c1b4',
      bone: '#f1eadf',
    },
    scene: {
      backdropCss: 'radial-gradient(circle at 50% 38%, #fbf9f5 0%, #f1ebe2 75%, #e7dfd4 100%)',
      canvasBgHex: '#f5f1eb',
      floorShadowOpacity: 0.14,
    },
    defaultMuscleOpacity: 1.0,
    materials: {
      muscle: {
        color: '#d8c1b4',
        roughness: 0.84,
        metalness: 0.02,
        sheen: 0.18,
        sheenColor: '#f5e8df',
      },
      bone: {
        color: '#f1eadf',
        roughness: 0.72,
        metalness: 0.02,
      },
      joint: {
        color: '#e3d8cb',
        roughness: 0.78,
        metalness: 0.02,
      },
    },
    lighting: {
      hemiSky: '#fffdf8',
      hemiGround: '#d9cbbd',
      hemiIntensity: 1.05,
      keyColor: '#fff7ec',
      keyIntensity: 1.85,
      fillColor: '#eef2f6',
      fillIntensity: 0.7,
      rimColor: '#fff0dd',
      rimIntensity: 1.1,
      envIntensity: 0.42,
    },
  },
  {
    id: 'slate',
    optionTag: 'Option B',
    label: 'Architectural Slate / Marble',
    tagline: 'High-contrast sculptural gray marble',
    description:
      'Cool light-slate musculature (#b8c3cf) under crisp directional studio lighting to emphasize muscle bellies, separations, and joint landmarks.',
    swatches: {
      backdrop: '#eef1f5',
      muscle: '#b8c3cf',
      bone: '#e5e9ef',
    },
    scene: {
      backdropCss: 'radial-gradient(circle at 50% 38%, #f8fafc 0%, #edf1f6 72%, #e1e7ef 100%)',
      canvasBgHex: '#eef1f5',
      floorShadowOpacity: 0.16,
    },
    defaultMuscleOpacity: 1.0,
    materials: {
      muscle: {
        color: '#b8c3cf',
        roughness: 0.68,
        metalness: 0.08,
        sheen: 0.12,
        sheenColor: '#f1f5f9',
      },
      bone: {
        color: '#e6ebf1',
        roughness: 0.58,
        metalness: 0.04,
      },
      joint: {
        color: '#cbd5e1',
        roughness: 0.65,
        metalness: 0.05,
      },
    },
    lighting: {
      hemiSky: '#ffffff',
      hemiGround: '#b8c4d4',
      hemiIntensity: 0.9,
      keyColor: '#ffffff',
      keyIntensity: 2.15,
      fillColor: '#dbeafe',
      fillIntensity: 0.6,
      rimColor: '#e2e8f0',
      rimIntensity: 1.35,
      envIntensity: 0.5,
    },
  },
  {
    id: 'ghost',
    optionTag: 'Option C',
    label: 'Ghost-Muscle + Solid Bone',
    tagline: 'Frosted translucent muscle over crisp ivory skeleton',
    description:
      'Monocolor frosted-glass muscle layer tuned for the light studio backdrop, keeping shoulders, elbows, and wrist bones continuously visible underneath.',
    swatches: {
      backdrop: '#f4f5f7',
      muscle: '#98a6b5',
      bone: '#ebe6dc',
    },
    scene: {
      backdropCss: 'radial-gradient(circle at 50% 38%, #ffffff 0%, #f1f3f6 72%, #e6e9ef 100%)',
      canvasBgHex: '#f4f5f7',
      floorShadowOpacity: 0.15,
    },
    defaultMuscleOpacity: 0.36,
    materials: {
      muscle: {
        color: '#8f9fae',
        roughness: 0.35,
        metalness: 0.05,
        clearcoat: 0.3,
        clearcoatRoughness: 0.35,
        sheen: 0.25,
        sheenColor: '#e2e8f0',
        ghostMode: true,
      },
      bone: {
        color: '#ebe6dc',
        roughness: 0.66,
        metalness: 0.03,
      },
      joint: {
        color: '#cbd5e1',
        roughness: 0.6,
        metalness: 0.04,
      },
    },
    lighting: {
      hemiSky: '#ffffff',
      hemiGround: '#cfd6df',
      hemiIntensity: 1.0,
      keyColor: '#ffffff',
      keyIntensity: 2.0,
      fillColor: '#e2e8f0',
      fillIntensity: 0.7,
      rimColor: '#f8fafc',
      rimIntensity: 1.3,
      envIntensity: 0.55,
    },
  },
];

export function getStylePreset(id: MonocolorStyleId): MonocolorStylePreset {
  return MONOCOLOR_STYLES.find((s) => s.id === id) ?? MONOCOLOR_STYLES[0];
}
