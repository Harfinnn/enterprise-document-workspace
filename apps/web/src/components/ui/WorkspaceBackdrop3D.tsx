import { useEffect, useRef } from "react";
import * as THREE from "three";

interface WorkspaceBackdrop3DProps {
  nodeColor?: string;
  accentColor?: string;
}

interface FloatingDoc {
  group: THREE.Group;
  baseY: number;
  baseRotX: number;
  baseRotY: number;
  speed: number;
  phase: number;
}

export default function WorkspaceBackdrop3D({
  // Sesuaikan hex ini dengan token warna edw-cyan dan edw-teal di CSS/Tailwind Anda
  nodeColor = "#22d3ee",
  accentColor = "#14b8a6",
}: WorkspaceBackdrop3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.z = 22;

    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.domElement.className = "block h-full w-full";
    container.appendChild(renderer.domElement);

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];

    // 1. Cincin orbital tipis (menggantikan lingkaran border statis)
    const outerRingGeo = new THREE.TorusGeometry(7.2, 0.018, 8, 96);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: nodeColor,
      transparent: true,
      opacity: 0.16,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.position.set(5.5, 1.5, -4);
    outerRing.rotation.set(0.45, -0.35, 0);
    scene.add(outerRing);

    const innerRingGeo = new THREE.TorusGeometry(5.1, 0.015, 8, 84);
    const innerRingMat = new THREE.MeshBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.2,
    });
    const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
    innerRing.position.set(5.5, 1.5, -4);
    innerRing.rotation.set(-0.5, 0.4, 0.2);
    scene.add(innerRing);

    geometries.push(outerRingGeo, innerRingGeo);
    materials.push(outerRingMat, innerRingMat);

    // 2. Lembaran dokumen 3D minimalis (representasi EDW)
    const createDocMesh = (scale: number, opacity: number) => {
      const group = new THREE.Group();
      const sheetGeo = new THREE.PlaneGeometry(2.4, 3.1);
      const fillMat = new THREE.MeshBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: opacity * 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      group.add(new THREE.Mesh(sheetGeo, fillMat));

      const edgesGeo = new THREE.EdgesGeometry(sheetGeo);
      const edgesMat = new THREE.LineBasicMaterial({
        color: nodeColor,
        transparent: true,
        opacity,
      });
      group.add(new THREE.LineSegments(edgesGeo, edgesMat));

      // Garis teks abstrak di dalam dokumen
      const lineCoords = new Float32Array([
        -0.8, 0.95, 0.01, 0.3, 0.95, 0.01, -0.8, 0.52, 0.01, 0.8, 0.52, 0.01,
        -0.8, 0.15, 0.01, 0.8, 0.15, 0.01, -0.8, -0.22, 0.01, 0.55, -0.22, 0.01,
        -0.8, -0.6, 0.01, 0.72, -0.6, 0.01, -0.8, -0.97, 0.01, 0.25, -0.97,
        0.01,
      ]);
      const textGeo = new THREE.BufferGeometry();
      textGeo.setAttribute(
        "position",
        new THREE.BufferAttribute(lineCoords, 3),
      );
      const textMat = new THREE.LineBasicMaterial({
        color: nodeColor,
        transparent: true,
        opacity: opacity * 0.55,
      });
      group.add(new THREE.LineSegments(textGeo, textMat));

      group.scale.setScalar(scale);
      geometries.push(sheetGeo, edgesGeo, textGeo);
      materials.push(fillMat, edgesMat, textMat);
      return group;
    };

    const docConfigs = [
      {
        x: 6.4,
        y: 4.1,
        z: -2.5,
        s: 1.0,
        op: 0.28,
        rx: 0.12,
        ry: -0.35,
        sp: 0.7,
        ph: 0.0,
      },
      {
        x: 8.1,
        y: -0.4,
        z: -1.8,
        s: 0.82,
        op: 0.24,
        rx: -0.08,
        ry: -0.45,
        sp: 0.9,
        ph: 1.3,
      },
      {
        x: 4.6,
        y: -3.2,
        z: -3.5,
        s: 0.95,
        op: 0.2,
        rx: 0.1,
        ry: 0.28,
        sp: 0.6,
        ph: 2.6,
      },
      {
        x: 2.9,
        y: 5.5,
        z: -5.5,
        s: 0.68,
        op: 0.16,
        rx: -0.14,
        ry: -0.2,
        sp: 0.55,
        ph: 4.1,
      },
      {
        x: -5.8,
        y: -4.8,
        z: -5.2,
        s: 0.75,
        op: 0.14,
        rx: 0.08,
        ry: 0.35,
        sp: 0.65,
        ph: 0.8,
      },
    ];

    const floatingDocs: FloatingDoc[] = docConfigs.map((cfg) => {
      const group = createDocMesh(cfg.s, cfg.op);
      group.position.set(cfg.x, cfg.y, cfg.z);
      group.rotation.set(cfg.rx, cfg.ry, 0);
      scene.add(group);
      return {
        group,
        baseY: cfg.y,
        baseRotX: cfg.rx,
        baseRotY: cfg.ry,
        speed: cfg.sp,
        phase: cfg.ph,
      };
    });

    // 3. Partikel & jaringan koneksi (kolaborasi + keamanan)
    const particleCount = 54;
    const positions = new Float32Array(particleCount * 3);
    const velocities: { x: number; y: number; z: number }[] = [];

    for (let i = 0; i < particleCount; i++) {
      const i3 = i * 3;
      positions[i3] = (Math.random() - 0.5) * 26;
      positions[i3 + 1] = (Math.random() - 0.5) * 22;
      positions[i3 + 2] = (Math.random() - 0.5) * 10 - 2;

      velocities.push({
        x: (Math.random() - 0.5) * 0.012,
        y: (Math.random() - 0.5) * 0.012,
        z: (Math.random() - 0.5) * 0.006,
      });
    }

    const particleGeo = new THREE.BufferGeometry();
    const particlePosAttr = new THREE.BufferAttribute(positions, 3);
    particleGeo.setAttribute("position", particlePosAttr);

    const particleMat = new THREE.PointsMaterial({
      color: nodeColor,
      size: 0.14,
      transparent: true,
      opacity: 0.5,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    scene.add(particles);

    const maxSegments = (particleCount * (particleCount - 1)) / 2;
    const linePositions = new Float32Array(maxSegments * 2 * 3);
    const lineGeo = new THREE.BufferGeometry();
    const linePosAttr = new THREE.BufferAttribute(linePositions, 3);
    lineGeo.setAttribute("position", linePosAttr);
    lineGeo.setDrawRange(0, 0);

    const lineMat = new THREE.LineBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.16,
    });
    const lines = new THREE.LineSegments(lineGeo, lineMat);
    scene.add(lines);

    geometries.push(particleGeo, lineGeo);
    materials.push(particleMat, lineMat);

    // ResizeObserver agar aman saat panel kiri hidden di mobile
    const updateSize = () => {
      const { clientWidth: width, clientHeight: height } = container;
      if (width === 0 || height === 0) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(container);
    updateSize();

    // Mouse parallax halus
    const targetMouse = { x: 0, y: 0 };
    const handleMouseMove = (event: MouseEvent) => {
      targetMouse.x = (event.clientX / window.innerWidth) * 2 - 1;
      targetMouse.y = -((event.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("mousemove", handleMouseMove, { passive: true });

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    const maxDistSq = 4.6 * 4.6;
    const updateNetwork = () => {
      let ptr = 0;
      for (let i = 0; i < particleCount; i++) {
        const i3 = i * 3;
        if (!prefersReducedMotion) {
          positions[i3] += velocities[i].x;
          positions[i3 + 1] += velocities[i].y;
          positions[i3 + 2] += velocities[i].z;

          if (positions[i3] > 13 || positions[i3] < -13) velocities[i].x *= -1;
          if (positions[i3 + 1] > 11 || positions[i3 + 1] < -11)
            velocities[i].y *= -1;
          if (positions[i3 + 2] > 3 || positions[i3 + 2] < -7)
            velocities[i].z *= -1;
        }

        for (let j = i + 1; j < particleCount; j++) {
          const j3 = j * 3;
          const dx = positions[i3] - positions[j3];
          const dy = positions[i3 + 1] - positions[j3 + 1];
          const dz = positions[i3 + 2] - positions[j3 + 2];
          const distSq = dx * dx + dy * dy + dz * dz;

          if (distSq < maxDistSq) {
            linePositions[ptr++] = positions[i3];
            linePositions[ptr++] = positions[i3 + 1];
            linePositions[ptr++] = positions[i3 + 2];
            linePositions[ptr++] = positions[j3];
            linePositions[ptr++] = positions[j3 + 1];
            linePositions[ptr++] = positions[j3 + 2];
          }
        }
      }

      particlePosAttr.needsUpdate = true;
      linePosAttr.needsUpdate = true;
      lineGeo.setDrawRange(0, ptr / 3);
    };

    let rafId = 0;
    const startTime = performance.now();

    const animate = () => {
      const elapsed = (performance.now() - startTime) * 0.001;

      outerRing.rotation.z = elapsed * 0.08;
      innerRing.rotation.z = -elapsed * 0.11;

      for (const doc of floatingDocs) {
        doc.group.position.y =
          doc.baseY + Math.sin(elapsed * doc.speed + doc.phase) * 0.35;
        doc.group.rotation.y =
          doc.baseRotY + Math.sin(elapsed * doc.speed * 0.6 + doc.phase) * 0.14;
        doc.group.rotation.x =
          doc.baseRotX + Math.cos(elapsed * doc.speed * 0.5 + doc.phase) * 0.06;
      }

      updateNetwork();

      // Parallax kamera mengikuti mouse
      camera.position.x += (targetMouse.x * 1.4 - camera.position.x) * 0.04;
      camera.position.y += (targetMouse.y * 0.9 - camera.position.y) * 0.04;
      camera.lookAt(0, 0, 0);

      renderer.render(scene, camera);

      if (!prefersReducedMotion) {
        rafId = requestAnimationFrame(animate);
      }
    };

    if (prefersReducedMotion) {
      updateNetwork();
      renderer.render(scene, camera);
    } else {
      animate();
    }

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener("mousemove", handleMouseMove);
      geometries.forEach((geo) => geo.dispose());
      materials.forEach((mat) => mat.dispose());
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [nodeColor, accentColor]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
    />
  );
}
