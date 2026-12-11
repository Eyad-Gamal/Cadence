import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

interface StudioScene3DProps {
  className?: string;
  interactive?: boolean;
}

interface OrbitNode {
  mesh: THREE.Mesh;
  radius: number;
  speed: number;
  phase: number;
  inclination: number;
  yOffset: number;
}

interface FloatingFrame {
  group: THREE.Group;
  basePos: THREE.Vector3;
  baseRot: THREE.Euler;
  phase: number;
  amp: number;
}

function createArchitecturalTile(
  width: number,
  height: number,
  accentHex: number,
  style: 'video' | 'whiteboard' | 'telemetry'
): THREE.Group {
  const group = new THREE.Group();

  // Outer chamfered matte charcoal bezel
  const bezelGeo = new THREE.BoxGeometry(width, height, 0.08);
  const bezelMat = new THREE.MeshStandardMaterial({
    color: 0x24201d,
    roughness: 0.48,
    metalness: 0.28,
  });
  const bezel = new THREE.Mesh(bezelGeo, bezelMat);
  group.add(bezel);

  // Inner ceramic plate
  const plateGeo = new THREE.BoxGeometry(width - 0.14, height - 0.14, 0.09);
  const plateMat = new THREE.MeshStandardMaterial({
    color: style === 'video' ? 0xefeae0 : 0xf7f4ed,
    roughness: 0.78,
    metalness: 0.04,
  });
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.position.z = 0.008;
  group.add(plate);

  // Status LED indicator
  const ledGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.03, 18);
  ledGeo.rotateX(Math.PI / 2);
  const ledMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 0.35,
    roughness: 0.3,
  });
  const led = new THREE.Mesh(ledGeo, ledMat);
  led.position.set(-width / 2 + 0.17, height / 2 - 0.16, 0.06);
  group.add(led);

  // Minimalist tactile content bars inside each tile
  const detailMat = new THREE.MeshStandardMaterial({
    color: 0x1c1917,
    roughness: 0.6,
    metalness: 0.12,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    roughness: 0.42,
    metalness: 0.15,
  });

  if (style === 'video') {
    // Architectural portrait ring silhouette
    const ringGeo = new THREE.TorusGeometry(0.24, 0.025, 16, 40);
    const ring = new THREE.Mesh(ringGeo, detailMat);
    ring.position.set(0, 0.05, 0.065);
    group.add(ring);

    const coreGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.025, 24);
    coreGeo.rotateX(Math.PI / 2);
    const core = new THREE.Mesh(coreGeo, accentMat);
    core.position.set(0, 0.05, 0.065);
    group.add(core);

    const barGeo = new THREE.BoxGeometry(width * 0.42, 0.045, 0.02);
    const bar = new THREE.Mesh(barGeo, detailMat);
    bar.position.set(0, -height / 2 + 0.2, 0.065);
    group.add(bar);
  } else if (style === 'whiteboard') {
    // Vector stroke motif on ceramic canvas
    const stroke1 = new THREE.Mesh(new THREE.BoxGeometry(width * 0.56, 0.035, 0.02), accentMat);
    stroke1.position.set(-0.08, 0.12, 0.065);
    stroke1.rotation.z = 0.18;
    group.add(stroke1);

    const stroke2 = new THREE.Mesh(new THREE.BoxGeometry(width * 0.44, 0.028, 0.02), detailMat);
    stroke2.position.set(0.12, -0.06, 0.065);
    stroke2.rotation.z = -0.14;
    group.add(stroke2);

    const node = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.025), detailMat);
    node.position.set(-0.34, -0.14, 0.065);
    group.add(node);
  } else {
    // 5 tactile audio / encryption signal meters
    const heights = [0.22, 0.42, 0.3, 0.52, 0.26];
    heights.forEach((barH, idx) => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.085, barH, 0.028),
        idx === 3 ? accentMat : detailMat
      );
      m.position.set(-0.32 + idx * 0.16, -0.26 + barH / 2, 0.065);
      group.add(m);
    });
  }

  return group;
}

export const StudioScene3D: React.FC<StudioScene3DProps> = ({
  className = '',
  interactive = true,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglFallback, setWebglFallback] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFallback(true);
      return;
    }

    if (!renderer) {
      setWebglFallback(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const canvas = renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.setAttribute('aria-hidden', 'true');
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    camera.position.set(0, 0.25, 9.6);

    // Warm architectural studio lighting
    const hemiLight = new THREE.HemisphereLight(0xfffbf2, 0xd4cab8, 1.35);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.65);
    keyLight.position.set(4.5, 6.0, 5.5);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0xd14d28, 2.2, 14);
    rimLight.position.set(-4.2, 1.8, -2.5);
    scene.add(rimLight);

    const sageFill = new THREE.PointLight(0x3d6b59, 1.2, 12);
    sageFill.position.set(3.8, -2.2, 2.4);
    scene.add(sageFill);

    // Root diorama group for smooth parallax rotation
    const diorama = new THREE.Group();
    scene.add(diorama);

    // Central sculptural acoustic ring
    const ringGroup = new THREE.Group();
    diorama.add(ringGroup);

    const outerTorusMat = new THREE.MeshStandardMaterial({
      color: 0x26221f,
      roughness: 0.36,
      metalness: 0.62,
    });
    const outerTorus = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.045, 24, 96), outerTorusMat);
    ringGroup.add(outerTorus);

    const brassTorusMat = new THREE.MeshStandardMaterial({
      color: 0xc88a2b,
      roughness: 0.28,
      metalness: 0.78,
    });
    const innerBrassTorus = new THREE.Mesh(
      new THREE.TorusGeometry(0.84, 0.022, 18, 84),
      brassTorusMat
    );
    innerBrassTorus.rotation.x = Math.PI * 0.28;
    innerBrassTorus.rotation.y = Math.PI * 0.16;
    ringGroup.add(innerBrassTorus);

    // Ceramic core nucleus
    const coreMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.36, 2),
      new THREE.MeshStandardMaterial({
        color: 0xf4efe6,
        roughness: 0.45,
        metalness: 0.12,
      })
    );
    ringGroup.add(coreMesh);

    const coreAccentRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.49, 0.018, 16, 64),
      new THREE.MeshStandardMaterial({
        color: 0xd14d28,
        roughness: 0.35,
        metalness: 0.3,
      })
    );
    coreAccentRing.rotation.x = -Math.PI * 0.35;
    ringGroup.add(coreAccentRing);

    // 24 acoustic radial bars around the central ring
    const acousticBars: { mesh: THREE.Mesh; angle: number; baseScale: number }[] = [];
    const barGeo = new THREE.BoxGeometry(0.036, 0.18, 0.036);
    const barMatDark = new THREE.MeshStandardMaterial({
      color: 0x1c1917,
      roughness: 0.42,
      metalness: 0.45,
    });
    const barMatAccent = new THREE.MeshStandardMaterial({
      color: 0xd14d28,
      roughness: 0.38,
      metalness: 0.25,
    });

    const barCount = 24;
    for (let i = 0; i < barCount; i++) {
      const angle = (i / barCount) * Math.PI * 2;
      const bar = new THREE.Mesh(barGeo, i % 6 === 0 ? barMatAccent : barMatDark);
      const radius = 1.38;
      bar.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, 0);
      bar.rotation.z = angle - Math.PI / 2;
      ringGroup.add(bar);
      acousticBars.push({ mesh: bar, angle, baseScale: 0.75 + (i % 3) * 0.25 });
    }

    // 5 Orbiting P2P mesh peer nodes
    const nodeColors = [0xd14d28, 0x3d6b59, 0xc88a2b, 0x1c1917, 0x57534e];
    const orbitNodes: OrbitNode[] = nodeColors.map((hex, i) => {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.115 + (i === 0 ? 0.025 : 0), 24, 24),
        new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.35,
          metalness: 0.25,
        })
      );
      diorama.add(mesh);
      return {
        mesh,
        radius: 1.95 + (i % 3) * 0.26,
        speed: 0.28 + i * 0.055,
        phase: (i / nodeColors.length) * Math.PI * 2,
        inclination: (i - 2) * 0.24,
        yOffset: (i % 2 === 0 ? 1 : -1) * 0.22,
      };
    });

    // Dynamic P2P signal filaments connecting nodes <-> core & peers
    // Pairs: 5 node-to-core + 5 node-to-next-node = 10 segments -> 20 vertices
    const filamentVertexCount = orbitNodes.length * 4;
    const filamentPositions = new Float32Array(filamentVertexCount * 3);
    const filamentGeo = new THREE.BufferGeometry();
    filamentGeo.setAttribute('position', new THREE.BufferAttribute(filamentPositions, 3));
    const filamentMat = new THREE.LineBasicMaterial({
      color: 0x78716c,
      transparent: true,
      opacity: 0.34,
    });
    const filaments = new THREE.LineSegments(filamentGeo, filamentMat);
    diorama.add(filaments);

    // 3 Architectural floating studio frame tiles in spatial depth
    const frameSpecs: {
      w: number;
      h: number;
      accent: number;
      style: 'video' | 'whiteboard' | 'telemetry';
      pos: [number, number, number];
      rot: [number, number, number];
      phase: number;
    }[] = [
      {
        w: 1.56,
        h: 1.06,
        accent: 0xd14d28,
        style: 'video',
        pos: [-1.86, 1.02, -0.35],
        rot: [0.06, 0.32, -0.04],
        phase: 0.2,
      },
      {
        w: 1.58,
        h: 1.06,
        accent: 0x3d6b59,
        style: 'whiteboard',
        pos: [1.84, -0.76, 0.28],
        rot: [-0.08, -0.3, 0.04],
        phase: 2.1,
      },
      {
        w: 1.22,
        h: 0.86,
        accent: 0xc88a2b,
        style: 'telemetry',
        pos: [1.56, 1.18, -0.68],
        rot: [0.09, -0.24, 0.04],
        phase: 4.0,
      },
    ];

    const floatingFrames: FloatingFrame[] = frameSpecs.map((spec) => {
      const group = createArchitecturalTile(spec.w, spec.h, spec.accent, spec.style);
      const basePos = new THREE.Vector3(...spec.pos);
      const baseRot = new THREE.Euler(...spec.rot);
      group.position.copy(basePos);
      group.rotation.copy(baseRot);
      diorama.add(group);
      return {
        group,
        basePos,
        baseRot,
        phase: spec.phase,
        amp: 0.09,
      };
    });

    // Subtle architectural latitude orbital track
    const trackMat = new THREE.MeshBasicMaterial({
      color: 0xc9bfa9,
      transparent: true,
      opacity: 0.45,
    });
    const orbitalTrack = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.008, 8, 120), trackMat);
    orbitalTrack.rotation.x = Math.PI * 0.42;
    orbitalTrack.rotation.y = 0.22;
    diorama.add(orbitalTrack);

    // Resize observer with aspect-aware framing so all tiles stay cleanly inside the canvas
    const handleResize = () => {
      if (!renderer || !container) return;
      const width = Math.max(container.clientWidth, 1);
      const height = Math.max(container.clientHeight, 1);
      const aspect = width / height;
      camera.aspect = aspect;
      camera.position.z = Math.max(8.8, Math.min(13.2, 0.4 + 10.4 / Math.min(aspect, 1.35)));
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    handleResize();

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    // Pointer parallax
    const pointerTarget = { x: 0, y: 0 };
    const pointerCurrent = { x: 0, y: 0 };

    const handlePointerMove = (e: PointerEvent) => {
      if (!interactive) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      pointerTarget.x = Math.max(-1, Math.min(1, nx));
      pointerTarget.y = Math.max(-1, Math.min(1, ny));
    };

    const handlePointerLeave = () => {
      pointerTarget.x = 0;
      pointerTarget.y = 0;
    };

    if (interactive) {
      container.addEventListener('pointermove', handlePointerMove, { passive: true });
      container.addEventListener('pointerleave', handlePointerLeave, { passive: true });
    }

    // Pause render loop when offscreen
    let isVisible = true;
    let rafId = 0;
    const clock = new THREE.Clock();

    const updateFrame = (elapsed: number) => {
      // Smooth pointer parallax lerp
      pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * 0.06;
      pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * 0.06;

      diorama.rotation.y = pointerCurrent.x * 0.28 + Math.sin(elapsed * 0.35) * 0.08;
      diorama.rotation.x = pointerCurrent.y * 0.16 + Math.cos(elapsed * 0.28) * 0.04;

      // Sculptural ring breathing & spin
      ringGroup.rotation.z = elapsed * 0.08;
      innerBrassTorus.rotation.z = -elapsed * 0.22;
      coreMesh.rotation.y = elapsed * 0.24;
      coreMesh.rotation.x = elapsed * 0.14;
      coreAccentRing.rotation.z = elapsed * 0.36;

      // Acoustic waveform bar harmonics
      for (let i = 0; i < acousticBars.length; i++) {
        const b = acousticBars[i];
        const wave =
          b.baseScale +
          Math.sin(elapsed * 2.2 + b.angle * 3.0) * 0.32 +
          Math.cos(elapsed * 1.4 - b.angle * 2.0) * 0.18;
        b.mesh.scale.y = Math.max(0.35, wave);
      }

      // Orbiting mesh peers + P2P filament coordinates
      const posAttr = filamentGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < orbitNodes.length; i++) {
        const n = orbitNodes[i];
        const theta = elapsed * n.speed + n.phase;
        const x = Math.cos(theta) * n.radius;
        const z = Math.sin(theta) * n.radius * 0.68;
        const y = Math.sin(theta * 1.2 + n.inclination) * 0.72 + n.yOffset;
        n.mesh.position.set(x, y, z);
      }

      let ptr = 0;
      for (let i = 0; i < orbitNodes.length; i++) {
        const a = orbitNodes[i].mesh.position;
        const b = orbitNodes[(i + 1) % orbitNodes.length].mesh.position;

        // Segment 1: peer to central core
        posAttr.setXYZ(ptr++, 0, 0, 0);
        posAttr.setXYZ(ptr++, a.x, a.y, a.z);

        // Segment 2: peer to adjacent peer (mesh topology)
        posAttr.setXYZ(ptr++, a.x, a.y, a.z);
        posAttr.setXYZ(ptr++, b.x, b.y, b.z);
      }
      posAttr.needsUpdate = true;

      // Floating studio tiles breathing motion
      for (let i = 0; i < floatingFrames.length; i++) {
        const f = floatingFrames[i];
        f.group.position.y = f.basePos.y + Math.sin(elapsed * 0.9 + f.phase) * f.amp;
        f.group.rotation.y = f.baseRot.y + Math.sin(elapsed * 0.55 + f.phase) * 0.05;
        f.group.rotation.x = f.baseRot.x + Math.cos(elapsed * 0.65 + f.phase) * 0.03;
      }

      renderer?.render(scene, camera);
    };

    const animate = () => {
      if (!isVisible) return;
      rafId = window.requestAnimationFrame(animate);
      updateFrame(clock.getElapsedTime());
    };

    if (prefersReducedMotion) {
      updateFrame(1.4);
    } else {
      animate();
    }

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        if (visible && !isVisible && !prefersReducedMotion) {
          isVisible = true;
          clock.getDelta();
          animate();
        } else if (!visible && isVisible) {
          isVisible = false;
          window.cancelAnimationFrame(rafId);
        }
      },
      { threshold: 0.05 }
    );
    intersectionObserver.observe(container);

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      window.cancelAnimationFrame(rafId);
      setWebglFallback(true);
    };
    canvas.addEventListener('webglcontextlost', handleContextLost, false);

    return () => {
      window.cancelAnimationFrame(rafId);
      intersectionObserver.disconnect();
      resizeObserver.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      if (interactive) {
        container.removeEventListener('pointermove', handlePointerMove);
        container.removeEventListener('pointerleave', handlePointerLeave);
      }
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
      renderer?.dispose();
      if (canvas.parentNode === container) {
        container.removeChild(canvas);
      }
    };
  }, [interactive]);

  return (
    <div
      className={`relative w-full h-full min-h-[360px] sm:min-h-[440px] select-none ${className}`}
      aria-label="Interactive 3D spatial diagram of Cadence peer-to-peer studio mesh"
    >
      {/* Subtle warm architectural framing rings */}
      <div
        className="pointer-events-none absolute inset-4 rounded-[28px] border border-stone-line/80 bg-gradient-to-br from-stone-surface/55 via-paper/20 to-stone-surface/40"
        aria-hidden="true"
      />

      {/* WebGL Canvas mount or Architectural CSS Fallback */}
      {webglFallback ? (
        <div className="relative z-10 flex h-full w-full items-center justify-center p-10">
          <div className="relative flex h-64 w-64 items-center justify-center rounded-full border border-stone-strong bg-stone-surface/80 shadow-card">
            <div className="h-44 w-44 rounded-full border-2 border-dashed border-terracotta/60 animate-[spin_28s_linear_infinite]" />
            <div className="absolute h-20 w-20 rounded-2xl bg-ink shadow-tactile-ink flex items-center justify-center">
              <span className="h-4 w-4 rounded-full bg-terracotta" />
            </div>
            <div className="absolute -left-10 top-6 rounded-xl border border-stone-line bg-paper px-3 py-2 shadow-tactile-sm">
              <span className="block font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                WebRTC Peer
              </span>
              <span className="font-mono text-xs font-semibold text-ink">DTLS · SRTP</span>
            </div>
            <div className="absolute -right-8 bottom-8 rounded-xl border border-stone-line bg-paper px-3 py-2 shadow-tactile-sm">
              <span className="block font-mono text-[10px] uppercase tracking-wider text-sage">
                Whiteboard
              </span>
              <span className="font-mono text-xs font-semibold text-ink">60 FPS Sync</span>
            </div>
          </div>
        </div>
      ) : (
        <div ref={containerRef} className="relative z-10 h-full w-full cursor-grab active:cursor-grabbing" />
      )}

      {/* Editorial studio telemetry corner badges */}
      <div className="pointer-events-none absolute left-7 top-7 z-20 flex items-center gap-2 rounded-full border border-stone-line bg-paper/90 px-3 py-1.5 backdrop-blur-sm shadow-sm">
        <span className="h-2 w-2 rounded-full bg-sage" />
        <span className="font-mono text-[11px] font-medium tracking-wide text-ink">
          P2P MESH · DTLS-SRTP
        </span>
      </div>

      <div className="pointer-events-none absolute right-7 top-7 z-20 hidden sm:flex items-center gap-2 rounded-full border border-stone-line bg-paper/90 px-3 py-1.5 backdrop-blur-sm shadow-sm">
        <span className="h-2 w-2 rounded-full bg-terracotta" />
        <span className="font-mono text-[11px] font-medium tracking-wide text-ink-muted">
          AES-256-GCM E2EE
        </span>
      </div>

      <div className="pointer-events-none absolute bottom-7 left-7 right-7 z-20 flex items-center justify-between text-[11px] font-mono text-ink-muted">
        <span className="rounded-md bg-paper/85 px-2.5 py-1 border border-stone-line/80">
          MOVE POINTER TO ORBIT STUDIO
        </span>
        <span className="hidden sm:inline-block rounded-md bg-paper/85 px-2.5 py-1 border border-stone-line/80 text-ink">
          01 / SPATIAL AUDIO + CANVAS
        </span>
      </div>
    </div>
  );
};
