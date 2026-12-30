import { useEffect, useRef } from "react";
import * as THREE from "three";

interface HeaderWave3DProps {
  primaryColor?: string;
  secondaryColor?: string;
  accentColor?: string;
}

interface WaveConfig {
  amp: number;
  freq: number;
  speed: number;
  phase: number;
  yFactor: number;
  opacity: number;
  color: string;
}

export default function HeaderWave3D({
  primaryColor = "#087D83",   // Sesuai warna gradient avatar Anda
  secondaryColor = "#14b8a6", // edw-teal
  accentColor = "#06b6d4",    // edw-cyan versi lebih terbaca di putih
}: HeaderWave3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -10, 10);
    camera.position.z = 5;

    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
    });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.domElement.className = "block h-full w-full";
    container.appendChild(renderer.domElement);

    const segments = 96;
    const waveConfigs: WaveConfig[] = [
      { amp: 10, freq: 2.6, speed: 0.65, phase: 0.0, yFactor: 0.48, opacity: 0.22, color: primaryColor },
      { amp: 13, freq: 2.0, speed: 0.45, phase: 1.7, yFactor: 0.54, opacity: 0.16, color: secondaryColor },
      { amp: 8,  freq: 3.4, speed: 0.85, phase: 3.2, yFactor: 0.42, opacity: 0.14, color: accentColor },
    ];

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];

    const waves = waveConfigs.map((cfg) => {
      const positions = new Float32Array(segments * 3);
      const geometry = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(positions, 3);
      geometry.setAttribute("position", posAttr);

      const material = new THREE.LineBasicMaterial({
        color: cfg.color,
        transparent: true,
        opacity: cfg.opacity,
        depthWrite: false,
      });

      const line = new THREE.Line(geometry, material);
      scene.add(line);

      geometries.push(geometry);
      materials.push(material);

      return { ...cfg, positions, posAttr };
    });

    // Titik node kecil yang menempel di gelombang utama
    const dotCount = 10;
    const dotPositions = new Float32Array(dotCount * 3);
    const dotGeo = new THREE.BufferGeometry();
    const dotPosAttr = new THREE.BufferAttribute(dotPositions, 3);
    dotGeo.setAttribute("position", dotPosAttr);

    const dotMat = new THREE.PointsMaterial({
      color: primaryColor,
      size: 3.5,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    scene.add(new THREE.Points(dotGeo, dotMat));

    geometries.push(dotGeo);
    materials.push(dotMat);

    let width = 1;
    let height = 1;
    let currentElapsed = 0;

    // Respons kursor halus hanya saat pointer di atas header
    const parentEl = container.parentElement;
    const targetMouse = { x: 0, y: 0 };
    const mouse = { x: 0, y: 0 };

    const handleMouseMove = (event: MouseEvent) => {
      if (!parentEl) return;
      const rect = parentEl.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      targetMouse.x = (event.clientX - rect.left) / rect.width;
      targetMouse.y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    };

    const handleMouseLeave = () => {
      targetMouse.x = 0;
      targetMouse.y = 0;
    };

    parentEl?.addEventListener("mousemove", handleMouseMove, { passive: true });
    parentEl?.addEventListener("mouseleave", handleMouseLeave);

    const dotStep = Math.floor((segments - 1) / (dotCount + 1));

    const draw = (elapsed: number) => {
      mouse.x += (targetMouse.x - mouse.x) * 0.05;
      mouse.y += (targetMouse.y - mouse.y) * 0.05;

      for (const wave of waves) {
        for (let i = 0; i < segments; i++) {
          const t = i / (segments - 1);
          const x = t * width;
          const y =
            height * wave.yFactor +
            Math.sin(t * Math.PI * wave.freq + elapsed * wave.speed + wave.phase + mouse.x * 1.4) *
              (wave.amp * (1 + Math.abs(mouse.y) * 0.2)) +
            Math.cos(t * Math.PI * (wave.freq * 0.5) - elapsed * wave.speed * 0.6) *
              (wave.amp * 0.35);

          const i3 = i * 3;
          wave.positions[i3] = x;
          wave.positions[i3 + 1] = y;
          wave.positions[i3 + 2] = 0;
        }
        wave.posAttr.needsUpdate = true;
      }

      const mainWave = waves[0];
      for (let d = 0; d < dotCount; d++) {
        const idx = (d + 1) * dotStep * 3;
        const d3 = d * 3;
        dotPositions[d3] = mainWave.positions[idx];
        dotPositions[d3 + 1] = mainWave.positions[idx + 1];
        dotPositions[d3 + 2] = 0.5;
      }
      dotPosAttr.needsUpdate = true;

      renderer.render(scene, camera);
    };

    const updateSize = () => {
      const nextWidth = container.clientWidth;
      const nextHeight = container.clientHeight;
      if (nextWidth === 0 || nextHeight === 0) return;

      width = nextWidth;
      height = nextHeight;

      camera.left = 0;
      camera.right = width;
      camera.top = height;
      camera.bottom = 0;
      camera.updateProjectionMatrix();

      renderer.setSize(width, height, false);
      draw(currentElapsed);
    };

    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(container);
    updateSize();

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    let rafId = 0;
    let isDisposed = false;
    const startTime = performance.now();

    const animate = () => {
      if (isDisposed || document.hidden) return;
      currentElapsed = (performance.now() - startTime) * 0.001;
      draw(currentElapsed);
      rafId = requestAnimationFrame(animate);
    };

    const handleVisibilityChange = () => {
      if (prefersReducedMotion || isDisposed) return;
      if (document.hidden) {
        cancelAnimationFrame(rafId);
      } else {
        cancelAnimationFrame(rafId);
        animate();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    if (prefersReducedMotion) {
      draw(0);
    } else {
      animate();
    }

    return () => {
      isDisposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      parentEl?.removeEventListener("mousemove", handleMouseMove);
      parentEl?.removeEventListener("mouseleave", handleMouseLeave);
      geometries.forEach((geo) => geo.dispose());
      materials.forEach((mat) => mat.dispose());
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [primaryColor, secondaryColor, accentColor]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
      style={{
        // Meredam sisi kiri (judul) dan ujung kanan (notifikasi & profil)
        WebkitMaskImage:
          "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.2) 22%, rgba(0,0,0,0.95) 55%, rgba(0,0,0,0.7) 85%, transparent 100%)",
        maskImage:
          "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.2) 22%, rgba(0,0,0,0.95) 55%, rgba(0,0,0,0.7) 85%, transparent 100%)",
      }}
    />
  );
}