import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { PointerLockControls, Sky, useGLTF } from "@react-three/drei";
import { Suspense, useEffect, useMemo, useRef } from "react";
import type {
  AnimationAction,
  AnimationClip,
  Group,
  Object3D,
} from "three";
import {
  AnimationMixer,
  MathUtils,
  Mesh,
  LoopRepeat,
  Quaternion,
  Vector3,
} from "three";
import { SkeletonUtils } from "three-stdlib";

const FIELD_SIZE = 300;
const BOUNDS = 120;
const SPAWN_RADIUS = 55;
const ANIM_CROSSFADE = 0.3;

type Species = "Cow" | "Horse";
type State = "Idle" | "Walk" | "Eating" | "Gallop";

type Agent = {
  id: number;
  species: Species;
  group: Group;
  mixer: AnimationMixer;
  actions: Record<string, AnimationAction | undefined>;
  clipMap: Record<State, string | undefined>;
  currentAction?: string;
  state: State;
  stateUntil: number;
  position: Vector3;
  velocity: Vector3;
  target: Vector3;
  turnRate: number;
  walkSpeed: number;
  gallopSpeed: number;
};

const stateWeights: Record<State, number> = {
  Idle: 0.3,
  Walk: 0.4,
  Eating: 0.2,
  Gallop: 0.1,
};

const stateDuration: Record<State, [number, number]> = {
  Idle: [2, 6],
  Walk: [4, 10],
  Eating: [3, 8],
  Gallop: [2, 5],
};

const animAliases: Record<State, string[]> = {
  Idle: ["Idle", "Idle_2", "Idle_Headlow"],
  Walk: ["Walk"],
  Eating: ["Eating"],
  Gallop: ["Gallop"],
};

const buildClipMap = (clips: AnimationClip[]) => {
  const names = clips.map((clip) => clip.name);
  const pickName = (state: State) => {
    for (const base of animAliases[state]) {
      const prefixed = `AnimalArmature|${base}`;
      if (names.includes(prefixed)) return prefixed;
    }
    for (const base of animAliases[state]) {
      if (names.includes(base)) return base;
    }
    const fuzzy = names.find((name) => new RegExp(state, "i").test(name));
    return fuzzy ?? names[0];
  };
  return {
    Idle: pickName("Idle"),
    Walk: pickName("Walk"),
    Eating: pickName("Eating"),
    Gallop: pickName("Gallop"),
  } satisfies Record<State, string | undefined>;
};

const randInRange = (min: number, max: number) =>
  MathUtils.lerp(min, max, Math.random());

const pickWeightedState = (): State => {
  const total = Object.values(stateWeights).reduce((sum, v) => sum + v, 0);
  let roll = Math.random() * total;
  for (const key of Object.keys(stateWeights) as State[]) {
    roll -= stateWeights[key];
    if (roll <= 0) return key;
  }
  return "Walk";
};

const pickDuration = (state: State) => {
  const [min, max] = stateDuration[state];
  return randInRange(min, max);
};

const randomSpawnPos = () =>
  new Vector3(
    randInRange(-SPAWN_RADIUS, SPAWN_RADIUS),
    0,
    randInRange(-SPAWN_RADIUS, SPAWN_RADIUS),
  );

const randomTarget = () =>
  new Vector3(
    randInRange(-SPAWN_RADIUS, SPAWN_RADIUS),
    0,
    randInRange(-SPAWN_RADIUS, SPAWN_RADIUS),
  );

const Ground = () => {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[FIELD_SIZE, FIELD_SIZE]} />
      <meshStandardMaterial
        color="#63c46a"
        roughness={0.95}
        metalness={0}
        flatShading
      />
    </mesh>
  );
};

const Landmarks = () => {
  const trees = useMemo(() => {
    const items: { position: Vector3; height: number; radius: number }[] = [];
    for (let i = 0; i < 22; i += 1) {
      const t = (i / 22) * Math.PI * 2;
      const r = 145 + (i % 5) * 6;
      items.push({
        position: new Vector3(Math.cos(t) * r, 0, Math.sin(t) * r),
        height: 6 + (i % 4) * 1.4,
        radius: 2.2 + (i % 3) * 0.6,
      });
    }
    return items;
  }, []);

  return (
    <group>
      {trees.map((tree, idx) => (
        <group key={idx} position={tree.position}>
          <mesh position={[0, tree.height * 0.2, 0]} castShadow>
            <cylinderGeometry args={[0.35, 0.45, tree.height * 0.45, 6]} />
            <meshStandardMaterial color="#9c6a3b" roughness={0.9} flatShading />
          </mesh>
          <mesh position={[0, tree.height * 0.75, 0]} castShadow>
            <coneGeometry args={[tree.radius, tree.height, 7]} />
            <meshStandardMaterial color="#57b868" roughness={0.85} flatShading />
          </mesh>
        </group>
      ))}
    </group>
  );
};

const Player = () => {
  const { camera } = useThree();
  const direction = useRef(new Vector3());
  const velocity = useRef(new Vector3());
  const keys = useRef({
    forward: false,
    backward: false,
    left: false,
    right: false,
    run: false,
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      switch (event.code) {
        case "KeyW":
          keys.current.forward = true;
          break;
        case "KeyS":
          keys.current.backward = true;
          break;
        case "KeyA":
          keys.current.left = true;
          break;
        case "KeyD":
          keys.current.right = true;
          break;
        case "ShiftLeft":
        case "ShiftRight":
          keys.current.run = true;
          break;
        default:
          break;
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      switch (event.code) {
        case "KeyW":
          keys.current.forward = false;
          break;
        case "KeyS":
          keys.current.backward = false;
          break;
        case "KeyA":
          keys.current.left = false;
          break;
        case "KeyD":
          keys.current.right = false;
          break;
        case "ShiftLeft":
        case "ShiftRight":
          keys.current.run = false;
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  useFrame((_, delta) => {
    direction.current.set(
      (keys.current.right ? 1 : 0) - (keys.current.left ? 1 : 0),
      0,
      (keys.current.backward ? 1 : 0) - (keys.current.forward ? 1 : 0),
    );

    if (direction.current.lengthSq() > 0) {
      direction.current.normalize();
    }

    const speed = keys.current.run ? 6.2 : 3.2;
    velocity.current.copy(direction.current).multiplyScalar(speed * delta);

    camera.translateX(velocity.current.x);
    camera.translateZ(velocity.current.z);
    camera.position.y = 2.2;
    camera.position.x = MathUtils.clamp(camera.position.x, -BOUNDS, BOUNDS);
    camera.position.z = MathUtils.clamp(camera.position.z, -BOUNDS, BOUNDS);
  });

  return <PointerLockControls makeDefault selector="#root" />;
};

type HerdProps = {
  cowScene: Group;
  horseScene: Group;
  cowAnimations: AnimationClip[];
  horseAnimations: AnimationClip[];
};

const Herd = ({ cowScene, horseScene, cowAnimations, horseAnimations }: HerdProps) => {
  const group = useRef<Group>(null);
  const agents = useRef<Agent[]>([]);
  const tempVec = useRef(new Vector3());
  const tempVec2 = useRef(new Vector3());
  const tempQuat = useRef(new Quaternion());

  useEffect(() => {
    if (!group.current) return;

    const created: Agent[] = [];
    const animals: Array<{
      species: Species;
      scene: Group;
      clips: AnimationClip[];
      clipMap: Record<State, string | undefined>;
    }> = [
      {
        species: "Cow",
        scene: cowScene,
        clips: cowAnimations,
        clipMap: buildClipMap(cowAnimations),
      },
      {
        species: "Horse",
        scene: horseScene,
        clips: horseAnimations,
        clipMap: buildClipMap(horseAnimations),
      },
    ];

    let id = 0;
    for (const entry of animals) {
      for (let i = 0; i < 5; i += 1) {
        const clone = SkeletonUtils.clone(entry.scene) as Group;
        clone.traverse((obj: Object3D) => {
          if (obj instanceof Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });

        const mixer = new AnimationMixer(clone);
        const actions: Record<string, AnimationAction | undefined> = {};
        for (const clip of entry.clips) actions[clip.name] = mixer.clipAction(clip);
        const rootAction = entry.clips.find((clip) => clip.name === "__root__");
        if (rootAction) {
          const action = mixer.clipAction(rootAction);
          action.play();
        }

        const initialState: State = pickWeightedState();
        const basePos = randomSpawnPos();
        const agent: Agent = {
          id,
          species: entry.species,
          group: clone,
          mixer,
          actions,
          clipMap: entry.clipMap,
          state: initialState,
          stateUntil: performance.now() / 1000 + pickDuration(initialState),
          position: basePos.clone(),
          velocity: new Vector3(),
          target: randomTarget(),
          turnRate: randInRange(1.4, 2.4),
          walkSpeed: randInRange(1.2, 2.0),
          gallopSpeed: randInRange(3.5, 4.8),
        };

        clone.position.copy(agent.position);
        clone.rotation.y = Math.random() * Math.PI * 2;
        group.current.add(clone);
        created.push(agent);
        id += 1;
      }
    }

    agents.current = created;

    for (const agent of created) {
      playState(agent, agent.state);
    }

    return () => {
      for (const agent of created) {
        agent.mixer.stopAllAction();
        group.current?.remove(agent.group);
      }
    };
  }, [cowScene, cowAnimations, horseScene, horseAnimations]);

  const playState = (agent: Agent, state: State) => {
    const clipName = agent.clipMap[state] ?? Object.keys(agent.actions)[0];
    if (!clipName) return;
    if (agent.currentAction === clipName) return;

    const next = agent.actions[clipName];
    if (!next) return;

    if (agent.currentAction && agent.actions[agent.currentAction]) {
      agent.actions[agent.currentAction]?.fadeOut(ANIM_CROSSFADE);
    }
    next.reset();
    next.setLoop(LoopRepeat, Infinity);
    next.clampWhenFinished = false;
    next.fadeIn(ANIM_CROSSFADE).play();
    agent.currentAction = clipName;
  };

  useFrame((_, delta) => {
    const time = performance.now() / 1000;
    const agentsList = agents.current;
    const temp = tempVec.current;
    const temp2 = tempVec2.current;
    const quat = tempQuat.current;

    for (let i = 0; i < agentsList.length; i += 1) {
      const agent = agentsList[i];
      agent.mixer.update(delta);

      if (time >= agent.stateUntil) {
        agent.state = pickWeightedState();
        agent.stateUntil = time + pickDuration(agent.state);
        if (agent.state === "Walk" || agent.state === "Gallop") {
          agent.target.copy(randomTarget());
        }
      }

      playState(agent, agent.state);

      const speed =
        agent.state === "Gallop"
          ? agent.gallopSpeed
          : agent.state === "Walk"
            ? agent.walkSpeed
            : 0;

      if (speed > 0.1 && time % 2 < delta) {
        console.log(
          `[${agent.species}#${agent.id}] state=${agent.state} speed=${speed.toFixed(1)} pos=(${agent.position.x.toFixed(1)}, ${agent.position.z.toFixed(1)})`,
        );
      }

      if (speed > 0.1) {
        temp.copy(agent.target).sub(agent.position);
        const dist = temp.length();
        if (dist < 2.5) {
          agent.target.copy(randomTarget());
        }

        temp.normalize();
        temp.multiplyScalar(speed);

        // Separation
        for (let j = 0; j < agentsList.length; j += 1) {
          if (i === j) continue;
          const other = agentsList[j];
          temp2.copy(agent.position).sub(other.position);
          const d = temp2.length();
          if (d > 0 && d < 4) {
            temp2.normalize().multiplyScalar((4 - d) * 0.6);
            temp.add(temp2);
          }
        }

        // Boundary push
        const edge = 8;
        if (Math.abs(agent.position.x) > BOUNDS - edge) {
          temp.x += -Math.sign(agent.position.x) * 1.8;
        }
        if (Math.abs(agent.position.z) > BOUNDS - edge) {
          temp.z += -Math.sign(agent.position.z) * 1.8;
        }

        agent.velocity.lerp(temp, 1 - Math.exp(-delta * 2.4));
        agent.velocity.y = 0;
        agent.position.addScaledVector(agent.velocity, delta);

        if (agent.velocity.lengthSq() > 0.0001) {
          const heading = Math.atan2(agent.velocity.x, agent.velocity.z);
          quat.setFromAxisAngle(new Vector3(0, 1, 0), heading);
          agent.group.quaternion.slerp(quat, 1 - Math.exp(-delta * agent.turnRate));
        }
      }

      agent.group.position.copy(agent.position);
    }
  });

  return <group ref={group} />;
};

const Scene = () => {
  const cow = useGLTF("/models/Cow.glb");
  const horse = useGLTF("/models/Horse.glb");

  return (
    <Canvas
      camera={{ position: [0, 2.2, 12], fov: 65 }}
      shadows
      gl={{ antialias: true }}
    >
      <Sky
        distance={450000}
        sunPosition={[100, 40, 60]}
        inclination={0.52}
        azimuth={0.25}
        rayleigh={0.5}
      />
      <fog attach="fog" args={["#d4f0ff", 80, 200]} />
      <ambientLight intensity={0.75} />
      <hemisphereLight args={["#cce8ff", "#a8e6a0", 0.55]} />
      <directionalLight
        position={[15, 25, 10]}
        intensity={1.4}
        color="#fff8f0"
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
      />

      <Suspense fallback={null}>
        <Herd
          cowScene={cow.scene as Group}
          cowAnimations={cow.animations}
          horseScene={horse.scene as Group}
          horseAnimations={horse.animations}
        />
      </Suspense>

      <Ground />
      <Landmarks />

      <Player />
    </Canvas>
  );
};

const App = () => {
  return (
    <div className="app">
      <header className="hud">
        <div className="title">Animal Test</div>
        <div className="subtitle">Click to enter | WASD to move | Shift to run | Look with mouse</div>
      </header>
      <main className="stage">
        <Scene />
      </main>
    </div>
  );
};

useGLTF.preload("/models/Cow.glb");
useGLTF.preload("/models/Horse.glb");

export default App;
