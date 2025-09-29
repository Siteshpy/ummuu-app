import React, { useEffect, useRef, useState } from "react";

const NUM_LANES = 4;
const NUM_SUBLANES = 3;
const PAIRS = [
  [0, 2],
  [1, 3],
];
const CANVAS_W = 600;
const CANVAS_H = 150;
const SPAWN_X = CANVAS_W + 40;
const LEFT_OUT = -80;
const STOPLINE_X = 80;
const VEH_LEN = 25;
const GAP = 10;
const BASE_SPEED = 1.6;
const TICK_MS = 33;

const ENHANCED_TIMING = {
  GREEN_MIN: 15,
  GREEN_MAX: 45,
  YELLOW_TIME: 8,
  RED_MIN: 10,
};

function randomColor() {
  const colors = ["#22c55e", "#f59e0b", "#3b82f6", "#ef4444", "#a855f7", "#14b8a6"];
  return colors[Math.floor(Math.random() * colors.length)];
}

export default function App() {
  const canvasRefs = [useRef(null), useRef(null), useRef(null), useRef(null)];
  const lanesRef = useRef([]);
  const runningRef = useRef(false);
  const lastTickRef = useRef(0);
  const animRef = useRef(null);
  const controllerTimeoutRef = useRef(null);
  const penaltiesRef = useRef([]);

  const [mode, setMode] = useState("adaptive");
  const [threshold, setThreshold] = useState(3);
  const [minGreen, setMinGreen] = useState(ENHANCED_TIMING.GREEN_MIN);
  const [maxGreen, setMaxGreen] = useState(ENHANCED_TIMING.GREEN_MAX);
  const [yellowTime, setYellowTime] = useState(ENHANCED_TIMING.YELLOW_TIME);
  const [fixedGreen, setFixedGreen] = useState(30);
  const [trafficPreset, setTrafficPreset] = useState("normal");

  const [avgWait, setAvgWait] = useState(0);
  const [throughput, setThroughput] = useState(0);
  const [perLanePassed, setPerLanePassed] = useState([0, 0, 0, 0]);
  const [cycleCount, setCycleCount] = useState(0);
  const [penalties, setPenalties] = useState(0);
  const [emergencyPenalties, setEmergencyPenalties] = useState(0);
  const [activeEmergencyLanes, setActiveEmergencyLanes] = useState([]);
  const [currentSignals, setCurrentSignals] = useState(["RED", "RED", "RED", "RED"]);

  const resetLanes = () => {
    const lanes = [];
    for (let i = 0; i < NUM_LANES; i++) {
      const subLanes = [];
      for (let j = 0; j < NUM_SUBLANES; j++) {
        subLanes.push({
          vehicles: [],
          isEmergencyLane: j === 2,
          signal: "RED"
        });
      }
      lanes.push({
        subLanes,
        nextId: 1,
        signal: "RED",
        signalSince: Date.now(),
        signalDuration: 0,
        emergency: false,
        emergencySince: 0,
        spawnProbPerSec: 0.10 + i * 0.02,
        passed: 0,
        waitTimes: []
      });
    }
    lanesRef.current = lanes;
    penaltiesRef.current = [];
    setPerLanePassed([0, 0, 0, 0]);
    setCycleCount(0);
    setAvgWait(0);
    setThroughput(0);
    setPenalties(0);
    setEmergencyPenalties(0);
    setActiveEmergencyLanes([]);
    setCurrentSignals(["RED", "RED", "RED", "RED"]);
  };

  const applyTrafficPreset = (preset) => {
    const lanes = lanesRef.current;
    if (!lanes) return;
    if (preset === "normal") {
      lanes.forEach((l, i) => (l.spawnProbPerSec = 0.12 + i * 0.02));
    } else if (preset === "evening") {
      lanes.forEach((l, i) => (l.spawnProbPerSec = 0.28 + i * 0.05));
    } else if (preset === "light") {
      lanes.forEach((l, i) => (l.spawnProbPerSec = 0.05 + i * 0.01));
    }
  };

  const spawnTick = () => {
    const lanes = lanesRef.current;
    if (!lanes) return;

    for (let i = 0; i < NUM_LANES; i++) {
      const probPerTick = lanes[i].spawnProbPerSec * (TICK_MS / 1000);
      if (Math.random() < probPerTick) {
        let targetSubLane = Math.floor(Math.random() * NUM_SUBLANES);
        const isEmergencyVehicle = Math.random() < 0.05;

        let isInWrongLane = false;
        if (isEmergencyVehicle && targetSubLane !== 2) {
          isInWrongLane = true;
          setEmergencyPenalties((prev) => prev + 1);
        } else if (!isEmergencyVehicle && targetSubLane === 2) {
          isInWrongLane = true;
          setPenalties((prev) => prev + 1);
        } else if (Math.random() < 0.15) {
          targetSubLane = Math.random() < 0.5 ? 0 : 1;
          if (Math.random() < 0.3) {
            isInWrongLane = true;
            setPenalties((prev) => prev + 1);
          }
        }

        const subLane = lanes[i].subLanes[targetSubLane];
        const sortedVehicles = [...subLane.vehicles].sort((a, b) => b.x - a.x);
        const rightmostVehicle = sortedVehicles[0];

        if (rightmostVehicle && rightmostVehicle.x > SPAWN_X - VEH_LEN - GAP * 2) {
          continue;
        }

        const newVehicle = {
          id: lanes[i].nextId++,
          x: SPAWN_X + Math.random() * 60,
          len: VEH_LEN,
          speed: BASE_SPEED + Math.random() * 0.6,
          stopped: false,
          waitStart: null,
          spawnTime: Date.now(),
          isAmbulance: isEmergencyVehicle,
          isInWrongLane,
          subLane: targetSubLane,
          color: isEmergencyVehicle ? "#ff6b6b" : randomColor(),
        };
        subLane.vehicles.push(newVehicle);
      }
    }
  };

  const simStep = () => {
    const lanes = lanesRef.current;
    for (let i = 0; i < NUM_LANES; i++) {
      const lane = lanes[i];

      for (let subLaneIdx = 0; subLaneIdx < NUM_SUBLANES; subLaneIdx++) {
        const subLane = lane.subLanes[subLaneIdx];

        subLane.vehicles.sort((a, b) => a.x - b.x);

        for (let idx = 0; idx < subLane.vehicles.length; idx++) {
          const v = subLane.vehicles[idx];
          const frontVehicle = idx > 0 ? subLane.vehicles[idx - 1] : null;

          const subLaneSignal = subLane.isEmergencyLane ? (lane.emergency ? "GREEN" : "RED") : lane.signal;

          let canMove = true;
          let moveAmount = v.speed;

          if (frontVehicle) {
            const frontRear = frontVehicle.x + frontVehicle.len;
            const safeStopPosition = frontRear + GAP;

            if (v.x <= safeStopPosition || v.x - moveAmount <= safeStopPosition) {
              v.x = Math.max(v.x, safeStopPosition + 1);
              v.stopped = true;
              if (!v.waitStart) v.waitStart = Date.now();
              continue;
            }
          }

          if (v.x >= STOPLINE_X && v.x <= STOPLINE_X + 50) {
            if (subLaneSignal === "RED") {
              canMove = false;
            } else if (subLaneSignal === "YELLOW") {
              if (v.stopped || v.x <= STOPLINE_X + 10) {
                canMove = false;
              }
            }
          }

          if (!canMove) {
            if (!v.stopped) {
              v.stopped = true;
              v.waitStart = Date.now();
            }
            if (v.x < STOPLINE_X) {
              v.x = STOPLINE_X;
            }
            continue;
          }

          if (v.stopped) {
            if (v.waitStart) {
              lane.waitTimes.push((Date.now() - v.waitStart) / 1000.0);
              v.waitStart = null;
            }
            v.stopped = false;
          }

          if (frontVehicle) {
            const frontRear = frontVehicle.x + frontVehicle.len;
            const maxSafeMove = v.x - (frontRear + GAP);
            moveAmount = Math.min(moveAmount, Math.max(0, maxSafeMove - 1));
          }

          if (moveAmount > 0) {
            v.x -= moveAmount;
          }
        }

        subLane.vehicles = subLane.vehicles.filter((v) => {
          if (v.x + v.len < LEFT_OUT) {
            if (v.waitStart) {
              lane.waitTimes.push((Date.now() - v.waitStart) / 1000.0);
            }
            lane.passed = (lane.passed || 0) + 1;
            return false;
          }
          return true;
        });
      }
    }
  };

  const drawAll = () => {
    for (let i = 0; i < NUM_LANES; i++) {
      const canvas = canvasRefs[i].current;
      if (!canvas) continue;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
      const lane = lanesRef.current[i];
      const subLaneHeight = 40;

      for (let subIdx = 0; subIdx < NUM_SUBLANES; subIdx++) {
        const y = 20 + subIdx * subLaneHeight;

        const gradient = ctx.createLinearGradient(0, y, 0, y + subLaneHeight - 5);
        if (lane.subLanes[subIdx].isEmergencyLane) {
          gradient.addColorStop(0, "#4a1d1d");
          gradient.addColorStop(1, "#2d1010");
        } else {
          gradient.addColorStop(0, "#1e3a5f");
          gradient.addColorStop(1, "#0f1b2a");
        }
        ctx.fillStyle = gradient;
        ctx.fillRect(0, y, CANVAS_W, subLaneHeight - 5);

        ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
        if (subIdx > 0) {
          ctx.fillRect(0, y - 2, CANVAS_W, 1);
        }

        if (lane.subLanes[subIdx].isEmergencyLane) {
          ctx.fillStyle = "#ff4444";
          for (let x = 10; x < CANVAS_W - 10; x += 30) {
            ctx.fillRect(x, y + 2, 15, 2);
          }
          ctx.fillStyle = "rgba(255, 68, 68, 0.2)";
          ctx.fillRect(0, y, CANVAS_W, subLaneHeight - 5);
        }

        ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
        ctx.fillRect(STOPLINE_X - 3, y, 6, subLaneHeight - 5);
        ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
        ctx.fillRect(STOPLINE_X - 5, y, 2, subLaneHeight - 5);
        ctx.fillRect(STOPLINE_X + 3, y, 2, subLaneHeight - 5);

        const subLane = lane.subLanes[subIdx];
        for (const v of subLane.vehicles) {
          ctx.fillStyle = "rgba(0, 0, 0, 0.3)";
          ctx.fillRect(v.x + 2, y + 12, v.len, 20);

          const vGradient = ctx.createLinearGradient(v.x, y + 8, v.x, y + 28);
          if (v.isInWrongLane) {
            vGradient.addColorStop(0, "#ffcc44");
            vGradient.addColorStop(1, "#ff8800");
          } else {
            const baseColor = v.color;
            vGradient.addColorStop(0, baseColor);
            const alphaColor = baseColor + "88";
            vGradient.addColorStop(1, alphaColor);
          }
          ctx.fillStyle = vGradient;
          ctx.fillRect(v.x, y + 8, v.len, 20);

          ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
          ctx.lineWidth = 1;
          ctx.strokeRect(v.x, y + 8, v.len, 20);

          if (v.isInWrongLane) {
            ctx.fillStyle = "#ff0000";
            ctx.fillRect(v.x + v.len - 6, y + 4, 6, 6);
            ctx.fillStyle = "#ffffff";
            ctx.font = "8px Arial";
            ctx.fillText("!", v.x + v.len - 4, y + 8);
          }

          if (v.isAmbulance) {
            const lightColor = Math.floor(Date.now() / 200) % 2 ? "#ff3b30" : "#1e90ff";
            ctx.fillStyle = lightColor;
            ctx.fillRect(v.x + v.len - 8, y + 2, 8, 4);
            const glowColor = lightColor + "66";
            ctx.fillStyle = glowColor;
            ctx.fillRect(v.x + v.len - 12, y, 12, 8);
          }

          ctx.fillStyle = "#2a2a2a";
          ctx.fillRect(v.x + 3, y + 28, 6, 3);
          ctx.fillRect(v.x + v.len - 10, y + 28, 6, 3);
          ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
          ctx.fillRect(v.x + 4, y + 28, 2, 1);
          ctx.fillRect(v.x + v.len - 8, y + 28, 2, 1);
        }

        const subSignal = subLane.isEmergencyLane ? (lane.emergency ? "GREEN" : "RED") : lane.signal;
        const signalColors = {
          "GREEN": "#22c55e",
          "YELLOW": "#f59e0b",
          "RED": "#ef4444"
        };

        const glowColor = signalColors[subSignal] + "44";
        ctx.fillStyle = glowColor;
        ctx.fillRect(8 + subIdx * 18, y + 1, 16, 10);
        
        ctx.fillStyle = signalColors[subSignal];
        ctx.fillRect(10 + subIdx * 18, y + 2, 12, 8);
        
        ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
        ctx.fillRect(11 + subIdx * 18, y + 3, 6, 2);
      }

      const totalQueued = lane.subLanes.reduce(
        (acc, subLane) => acc + subLane.vehicles.filter((v) => v.stopped).length,
        0
      );
      const totalActive = lane.subLanes.reduce(
        (acc, subLane) => acc + subLane.vehicles.length,
        0
      );

      ctx.fillStyle = "rgba(0, 0, 0, 0.7)";
      ctx.fillRect(70, 2, 180, 14);

      ctx.fillStyle = "#ffffff";
      ctx.font = "11px 'Segoe UI', sans-serif";
      ctx.fillText(`Queued: ${totalQueued}`, 75, 12);
      ctx.fillText(`Active: ${totalActive}`, 135, 12);

      ctx.fillStyle = "rgba(255, 68, 68, 0.9)";
      ctx.font = "10px 'Segoe UI', sans-serif";
      ctx.fillText("EMERGENCY", CANVAS_W - 80, CANVAS_H - 8);

      if (lane.emergency) {
        ctx.fillStyle = "#ff758c";
        ctx.font = "bold 11px 'Segoe UI', sans-serif";
        ctx.fillText("🚨 EMERGENCY ACTIVE", CANVAS_W - 140, 12);
      }
    }
  };

  const controllerRef = useRef({
    pairIndex: 0,
    mode: mode,
    state: "idle",
    greenStart: 0,
    redStart: 0,
    fixedTimer: 0,
  });

  const setSignalAll = (color) => {
    const lanes = lanesRef.current;
    const now = Date.now();
    const newSignals = [...currentSignals];

    for (let i = 0; i < NUM_LANES; i++) {
      if (!lanes[i].emergency) {
        lanes[i].signal = color;
        lanes[i].signalSince = now;
        newSignals[i] = color;
        lanes[i].subLanes.forEach((sub, idx) => {
          if (!sub.isEmergencyLane) {
            sub.signal = color;
          }
        });
        if (color === "RED") {
          lanes[i].redStart = now;
        }
      }
    }
    setCurrentSignals(newSignals);
  };

  const setSignalForPair = (pairIndex, color) => {
    const lanes = lanesRef.current;
    const now = Date.now();
    const newSignals = [...currentSignals];
    const pair = PAIRS[pairIndex];

    for (const laneId of pair) {
      if (!lanes[laneId].emergency) {
        lanes[laneId].signal = color;
        lanes[laneId].signalSince = now;
        lanes[laneId].redStart = color === "RED" ? now : lanes[laneId].redStart;
        newSignals[laneId] = color;

        lanes[laneId].subLanes.forEach((subLane) => {
          if (!subLane.isEmergencyLane) {
            subLane.signal = color;
          }
        });
      }
    }
    setCurrentSignals(newSignals);
  };

  const preemptTo = (targetLane) => {
    const lanes = lanesRef.current;
    const newSignals = [...currentSignals];

    for (let i = 0; i < NUM_LANES; i++) {
      lanes[i].signal = "RED";
      newSignals[i] = "RED";
      lanes[i].subLanes.forEach((subLane) => {
        if (!subLane.isEmergencyLane) {
          subLane.signal = "RED";
        }
      });
    }

    lanes[targetLane].emergency = true;
    lanes[targetLane].emergencySince = Date.now();
    lanes[targetLane].subLanes[2].signal = "GREEN";

    controllerRef.current.state = "emergency";
    setActiveEmergencyLanes((prev) => [...new Set([...prev, targetLane])]);
    setCurrentSignals(newSignals);
  };

  const controllerStep = () => {
    const cfg = {
      mode,
      threshold,
      minGreen,
      maxGreen,
      yellowTime,
      fixedGreen,
    };
    controllerRef.current.mode = cfg.mode;
    const lanes = lanesRef.current;

    const hasEmergency = lanes.some((lane) => lane.emergency);
    if (hasEmergency) {
      controllerTimeoutRef.current = setTimeout(controllerStep, 500);
      return;
    }

    if (cfg.mode === "fixed") {
      fixedCycle(cfg);
    } else {
      adaptiveCycle(cfg);
    }
  };

  const fixedCycle = (cfg) => {
    const c = controllerRef.current;
    const lanes = lanesRef.current;

    if (c.state === "idle" || c.state === "emergency") {
      setSignalAll("RED");

      controllerTimeoutRef.current = setTimeout(() => {
        if (!runningRef.current) return;

        setSignalForPair(c.pairIndex, "GREEN");
        c.greenStart = Date.now();
        c.state = "running";

        controllerTimeoutRef.current = setTimeout(
          () => fixedCycle(cfg),
          cfg.fixedGreen * 1000
        );
      }, ENHANCED_TIMING.RED_MIN * 1000);
      return;
    }

    if (c.state === "running") {
      const currentPair = PAIRS[c.pairIndex];
      setSignalForPair(c.pairIndex, "YELLOW");

      controllerTimeoutRef.current = setTimeout(() => {
        if (!runningRef.current) return;

        setSignalForPair(c.pairIndex, "RED");

        c.pairIndex = (c.pairIndex + 1) % PAIRS.length;
        setCycleCount((s) => s + 1);
        c.state = "idle";
        controllerTimeoutRef.current = setTimeout(controllerStep, 500);
      }, cfg.yellowTime * 1000);
    }
  };

  const adaptiveCycle = (cfg) => {
    const c = controllerRef.current;
    const lanes = lanesRef.current;

    if (c.state === "idle" || c.state === "emergency") {
      setSignalAll("RED");

      controllerTimeoutRef.current = setTimeout(() => {
        if (!runningRef.current) return;

        setSignalForPair(c.pairIndex, "GREEN");
        c.greenStart = Date.now();
        c.state = "running";

        controllerTimeoutRef.current = setTimeout(adaptiveCycle, 500, cfg);
      }, ENHANCED_TIMING.RED_MIN * 1000);
      return;
    }

    if (c.state === "running") {
      const currentPair = PAIRS[c.pairIndex];

      const queued = currentPair.reduce((acc, laneIdx) => {
        return (
          acc +
          lanes[laneIdx].subLanes.reduce(
            (subAcc, subLane) => subAcc + (subLane.isEmergencyLane ? 0 : subLane.vehicles.filter((v) => v.stopped).length),
            0
          )
        );
      }, 0);

      const elapsed = (Date.now() - c.greenStart) / 1000;

      if (elapsed < cfg.minGreen) {
        controllerTimeoutRef.current = setTimeout(() => adaptiveCycle(cfg), 500);
        return;
      }

      if (queued <= cfg.threshold || elapsed >= cfg.maxGreen) {
        setSignalForPair(c.pairIndex, "YELLOW");

        setTimeout(() => {
          if (!runningRef.current) return;

          setSignalForPair(c.pairIndex, "RED");

          c.pairIndex = (c.pairIndex + 1) % PAIRS.length;
          setCycleCount((s) => s + 1);
          c.state = "idle";

          controllerTimeoutRef.current = setTimeout(controllerStep, 500);
        }, cfg.yellowTime * 1000);
      } else {
        controllerTimeoutRef.current = setTimeout(() => adaptiveCycle(cfg), 500);
      }
    }
  };

  const pushMetricsToUI = () => {
    const lanes = lanesRef.current;
    const passed = lanes.map((l) => l.passed || 0);
    setPerLanePassed(passed);

    const allWaits = lanes.flatMap((l) => l.waitTimes || []);
    const avg = allWaits.length ? allWaits.reduce((a, b) => a + b, 0) / allWaits.length : 0;
    setAvgWait(Number(avg.toFixed(2)));

    const totalPassed = passed.reduce((a, b) => a + b, 0);
    const elapsedMinutes = Math.max((Date.now() - (lanes[0].startTime || Date.now())) / 60000, 1 / 60);
    setThroughput(Math.round(totalPassed / elapsedMinutes));
  };

  useEffect(() => {
    resetLanes();
    applyTrafficPreset(trafficPreset);
    return () => {
      runningRef.current = false;
      if (animRef.current) cancelAnimationFrame(animRef.current);
      if (controllerTimeoutRef.current) clearTimeout(controllerTimeoutRef.current);
    };
  }, []);

  const startSimulation = () => {
    if (runningRef.current) return;
    resetLanes();
    applyTrafficPreset(trafficPreset);
    lanesRef.current.forEach((l) => (l.startTime = Date.now()));
    controllerRef.current.state = "idle";
    controllerRef.current.pairIndex = 0;
    setCycleCount(0);
    runningRef.current = true;
    lastTickRef.current = Date.now();

    controllerStep();

    const loop = () => {
      if (!runningRef.current) return;
      const now = Date.now();
      const dt = now - lastTickRef.current;
      if (dt >= TICK_MS) {
        const steps = Math.floor(dt / TICK_MS);
        for (let s = 0; s < steps; s++) {
          spawnTick();
          simStep();
        }
        lastTickRef.current = now;
      }
      drawAll();
      pushMetricsToUI();
      animRef.current = requestAnimationFrame(loop);
    };
    animRef.current = requestAnimationFrame(loop);
  };

  const stopSimulation = () => {
    runningRef.current = false;
    if (animRef.current) cancelAnimationFrame(animRef.current);
    if (controllerTimeoutRef.current) {
      clearTimeout(controllerTimeoutRef.current);
      controllerTimeoutRef.current = null;
    }
  };

  const resetEverything = () => {
    stopSimulation();
    resetLanes();
    for (let i = 0; i < NUM_LANES; i++) {
      const canvas = canvasRefs[i].current;
      if (!canvas) continue;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    }
  };

  const injectEmergency = (laneId) => {
    const lanes = lanesRef.current;

    const emergencySubLane = lanes[laneId].subLanes[2];
    emergencySubLane.vehicles.push({
      id: lanes[laneId].nextId++,
      x: SPAWN_X,
      len: VEH_LEN + 10,
      speed: BASE_SPEED + 1,
      stopped: false,
      waitStart: null,
      spawnTime: Date.now(),
      isAmbulance: true,
      isInWrongLane: false,
      subLane: 2,
      color: "#ff6b6b",
    });

    preemptTo(laneId);
  };

  const closeEmergency = (laneId) => {
    const lanes = lanesRef.current;
    lanes[laneId].emergency = false;
    lanes[laneId].subLanes[2].signal = "RED";

    setActiveEmergencyLanes((prev) => prev.filter((id) => id !== laneId));

    if (!lanes.some((lane) => lane.emergency)) {
      controllerRef.current.state = "idle";
    }
  };

  return (
    <div style={{ 
      padding: "20px", 
      background: "linear-gradient(135deg, #667eea 0%, #764ba2 100%)", 
      minHeight: "100vh",
      fontFamily: "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif"
    }}>
      <div style={{ display: "flex", gap: "20px", maxWidth: "1400px", margin: "0 auto" }}>
        <div style={{ 
          flex: "0 0 320px", 
          background: "linear-gradient(145deg, #2a2d47, #1a1d35)",
          padding: "20px", 
          borderRadius: "16px", 
          boxShadow: "0 8px 32px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.1)",
          border: "1px solid rgba(255,255,255,0.1)"
        }}>
          <h1 style={{ 
            margin: "0 0 8px 0", 
            fontSize: "24px", 
            color: "#ffffff",
            background: "linear-gradient(135deg, #f093fb 0%, #f5576c 100%)",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
            fontWeight: "bold"
          }}>
            Enhanced Traffic Simulation
          </h1>
          <p style={{ 
            margin: "0 0 20px 0", 
            fontSize: "13px", 
            color: "rgba(255,255,255,0.7)",
            lineHeight: "1.5"
          }}>
            3 sub-lanes per lane • Enhanced timing • Penalty system • Emergency lanes
          </p>
          
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <div>
              <label style={{ 
                display: "block", 
                fontSize: "13px", 
                fontWeight: "600", 
                marginBottom: "6px", 
                color: "#e2e8f0"
              }}>
                Control Mode
              </label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                style={{ 
                  width: "104%", 
                  padding: "6px 6px", 
                  border: "1px solid rgba(255,255,255,0.2)", 
                  borderRadius: "8px",
                  background: "rgba(255,255,255,0.1)",
                  color: "white",
                  fontSize: "13px"
                }}
              >
                <option value="adaptive" style={{background: "#2a2d47", color: "white"}}>Adaptive Control</option>
                <option value="fixed" style={{background: "#2a2d47", color: "white"}}>Fixed Cycle</option>
              </select>
            </div>
            
            <div>
              <label style={{ 
                display: "block", 
                fontSize: "13px", 
                fontWeight: "600", 
                marginBottom: "6px", 
                color: "#e2e8f0"
              }}>
                Queue Threshold
              </label>
              <input
                type="number"
                min="0"
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                style={{ 
                  width: "100%", 
                  padding: "6px 6px", 
                  border: "1px solid rgba(255,255,255,0.2)", 
                  borderRadius: "8px",
                  background: "rgba(255,255,255,0.1)",
                  color: "white",
                  fontSize: "13px"
                }}
              />
            </div>
            
            <div>
              <label style={{ 
                display: "block", 
                fontSize: "13px", 
                fontWeight: "600", 
                marginBottom: "6px", 
                color: "#e2e8f0"
              }}>
                Min Green Time (s)
              </label>
              <input
                type="number"
                min="1"
                value={minGreen}
                onChange={(e) => setMinGreen(Number(e.target.value))}
                disabled={mode !== "adaptive"}
                style={{ 
                  width: "100%", 
                  padding: "6px 6px", 
                  border: "1px solid rgba(255,255,255,0.2)", 
                  borderRadius: "8px",
                  background: mode !== "adaptive" ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.1)",
                  color: mode !== "adaptive" ? "rgba(255,255,255,0.5)" : "white",
                  fontSize: "13px"
                }}
              />
            </div>
            
            <div>
              <label style={{ 
                display: "block", 
                fontSize: "13px", 
                fontWeight: "600", 
                marginBottom: "6px", 
                color: "#e2e8f0"
              }}>
                Max Green Time (s)
              </label>
              <input
                type="number"
                min="1"
                value={maxGreen}
                onChange={(e) => setMaxGreen(Number(e.target.value))}
                disabled={mode !== "adaptive"}
                style={{ 
                  width: "100%", 
                  padding: "6px 6px", 
                  border: "1px solid rgba(255,255,255,0.2)", 
                  borderRadius: "8px",
                  background: mode !== "adaptive" ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.1)",
                  color: mode !== "adaptive" ? "rgba(255,255,255,0.5)" : "white",
                  fontSize: "13px"
                }}
              />
            </div>
            
            <div>
              <label style={{ 
                display: "block", 
                fontSize: "13px", 
                fontWeight: "600", 
                marginBottom: "6px", 
                color: "#e2e8f0"
              }}>
                Fixed Green Time (s)
              </label>
              <input
                type="number"
                min="1"
                value={fixedGreen}
                onChange={(e) => setFixedGreen(Number(e.target.value))}
                disabled={mode !== "fixed"}
                style={{ 
                  width: "100%", 
                  padding: "6px 6px", 
                  border: "1px solid rgba(255,255,255,0.2)", 
                  borderRadius: "8px",
                  background: mode !== "fixed" ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.1)",
                  color: mode !== "fixed" ? "rgba(255,255,255,0.5)" : "white",
                  fontSize: "13px"
                }}
              />
            </div>
            
            <div>
              <label style={{ 
                display: "block", 
                fontSize: "13px", 
                fontWeight: "600", 
                marginBottom: "6px", 
                color: "#e2e8f0"
              }}>
                Yellow Duration (s)
              </label>
              <input
                type="number"
                min="1"
                value={yellowTime}
                onChange={(e) => setYellowTime(Number(e.target.value))}
                style={{ 
                  width: "100%", 
                  padding: "6px 6px", 
                  border: "1px solid rgba(255,255,255,0.2)", 
                  borderRadius: "8px",
                  background: "rgba(255,255,255,0.1)",
                  color: "white",
                  fontSize: "13px"
                }}
              />
            </div>
            
            <div>
              <label style={{ 
                display: "block", 
                fontSize: "13px", 
                fontWeight: "600", 
                marginBottom: "6px", 
                color: "#e2e8f0"
              }}>
                Traffic Density
              </label>
              <select
                value={trafficPreset}
                onChange={(e) => {
                  setTrafficPreset(e.target.value);
                  applyTrafficPreset(e.target.value);
                }}
                style={{ 
                  width: "104%", 
                  padding: "6px 6px", 
                  border: "1px solid rgba(255,255,255,0.2)", 
                  borderRadius: "8px",
                  background: "rgba(255,255,255,0.1)",
                  color: "white",
                  fontSize: "13px"
                }}
              >
                <option value="light" style={{background: "#2a2d47", color: "white"}}>Light Traffic</option>
                <option value="normal" style={{background: "#2a2d47", color: "white"}}>Normal Traffic</option>
                <option value="evening" style={{background: "#2a2d47", color: "white"}}>Rush Hour</option>
              </select>
            </div>
            
            <div style={{ display: "flex", gap: "8px", marginTop: "10px" }}>
              <button
                onClick={startSimulation}
                style={{ 
                  flex: "1", 
                  padding: "10px", 
                  border: "none", 
                  borderRadius: "8px", 
                  cursor: "pointer", 
                  background: "linear-gradient(135deg, #10b981, #059669)",
                  color: "white", 
                  fontWeight: "600",
                  fontSize: "13px",
                  boxShadow: "0 4px 12px rgba(16, 185, 129, 0.3)",
                  transition: "transform 0.2s ease"
                }}
                disabled={runningRef.current}
              >
                ▶ Start
              </button>
              <button
                onClick={stopSimulation}
                style={{ 
                  flex: "1", 
                  padding: "10px", 
                  border: "none", 
                  borderRadius: "8px", 
                  cursor: "pointer", 
                  background: "linear-gradient(135deg, #ef4444, #dc2626)",
                  color: "white", 
                  fontWeight: "600",
                  fontSize: "13px",
                  boxShadow: "0 4px 12px rgba(239, 68, 68, 0.3)"
                }}
                disabled={!runningRef.current}
              >
                ⏹ Stop
              </button>
              <button
                onClick={resetEverything}
                style={{ 
                  flex: "1", 
                  padding: "10px", 
                  border: "none", 
                  borderRadius: "8px", 
                  cursor: "pointer", 
                  background: "linear-gradient(135deg, #8b5cf6, #7c3aed)",
                  color: "white", 
                  fontWeight: "600",
                  fontSize: "13px",
                  boxShadow: "0 4px 12px rgba(139, 92, 246, 0.3)"
                }}
              >
                🔄 Reset
              </button>
            </div>
          </div>

          <div style={{ 
            marginTop: "20px",
            background: "rgba(255,255,255,0.05)",
            padding: "16px",
            borderRadius: "12px",
            border: "1px solid rgba(255,255,255,0.1)"
          }}>
            <h3 style={{ 
              fontSize: "16px", 
              marginBottom: "12px", 
              color: "#ffffff",
              fontWeight: "600"
            }}>
              📊 Performance Metrics
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={{ 
                display: "flex", 
                justifyContent: "space-between",
                padding: "6px 0",
                borderBottom: "1px solid rgba(255,255,255,0.1)"
              }}>
                <span style={{ fontSize: "13px", color: "rgba(255,255,255,0.8)" }}>Control Mode:</span>
                <span style={{ fontSize: "13px", color: "#60a5fa", fontWeight: "600" }}>{mode}</span>
              </div>
              <div style={{ 
                display: "flex", 
                justifyContent: "space-between",
                padding: "6px 0",
                borderBottom: "1px solid rgba(255,255,255,0.1)"
              }}>
                <span style={{ fontSize: "13px", color: "rgba(255,255,255,0.8)" }}>Current Signals:</span>
                <span style={{ fontSize: "12px", color: "#34d399" }}>{currentSignals.join(", ")}</span>
              </div>
              <div style={{ 
                display: "flex", 
                justifyContent: "space-between",
                padding: "6px 0",
                borderBottom: "1px solid rgba(255,255,255,0.1)"
              }}>
                <span style={{ fontSize: "13px", color: "rgba(255,255,255,0.8)" }}>Avg Wait Time:</span>
                <span style={{ fontSize: "13px", color: "#fbbf24", fontWeight: "600" }}>{avgWait}s</span>
              </div>
              <div style={{ 
                display: "flex", 
                justifyContent: "space-between",
                padding: "6px 0",
                borderBottom: "1px solid rgba(255,255,255,0.1)"
              }}>
                <span style={{ fontSize: "13px", color: "rgba(255,255,255,0.8)" }}>Throughput:</span>
                <span style={{ fontSize: "13px", color: "#34d399", fontWeight: "600" }}>{throughput} cars/min</span>
              </div>
              <div style={{ 
                display: "flex", 
                justifyContent: "space-between",
                padding: "6px 0",
                borderBottom: "1px solid rgba(255,255,255,0.1)"
              }}>
                <span style={{ fontSize: "13px", color: "rgba(255,255,255,0.8)" }}>Cycles:</span>
                <span style={{ fontSize: "13px", color: "#a78bfa", fontWeight: "600" }}>{cycleCount}</span>
              </div>
              <div style={{ 
                display: "flex", 
                justifyContent: "space-between",
                padding: "6px 0",
                borderBottom: "1px solid rgba(255,255,255,0.1)"
              }}>
                <span style={{ fontSize: "13px", color: "rgba(255,255,255,0.8)" }}>Passed:</span>
                <span style={{ fontSize: "12px", color: "#60a5fa" }}>{perLanePassed.join(", ")}</span>
              </div>
              <div style={{ 
                display: "flex", 
                justifyContent: "space-between",
                padding: "6px 0",
                borderBottom: "1px solid rgba(255,255,255,0.1)"
              }}>
                <span style={{ fontSize: "13px", color: "rgba(255,255,255,0.8)" }}>Violations:</span>
                <span style={{ fontSize: "13px", color: "#fb7185", fontWeight: "600" }}>{penalties}</span>
              </div>
              <div style={{ 
                display: "flex", 
                justifyContent: "space-between",
                padding: "6px 0"
              }}>
                <span style={{ fontSize: "13px", color: "rgba(255,255,255,0.8)" }}>Emergency:</span>
                <span style={{ fontSize: "13px", color: "#f87171", fontWeight: "600" }}>{emergencyPenalties}</span>
              </div>
            </div>
          </div>
          
          <div style={{ 
            marginTop: "16px",
            background: "rgba(239, 68, 68, 0.1)",
            padding: "16px",
            borderRadius: "12px",
            border: "1px solid rgba(239, 68, 68, 0.2)"
          }}>
            <h3 style={{ 
              fontSize: "16px", 
              marginBottom: "8px", 
              color: "#ff6b6b",
              fontWeight: "600"
            }}>
              🚨 Emergency Control
            </h3>
            <p style={{ 
              margin: "0 0 12px 0", 
              fontSize: "12px", 
              color: "rgba(255,255,255,0.7)",
              lineHeight: "1.4"
            }}>
              Inject emergency vehicles to activate priority lanes
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
              {[0, 1, 2, 3].map((i) => (
                <button
                  key={i}
                  onClick={() => injectEmergency(i)}
                  disabled={lanesRef.current[i]?.emergency}
                  style={{ 
                    padding: "8px", 
                    border: "none", 
                    borderRadius: "6px", 
                    cursor: "pointer", 
                    background: lanesRef.current[i]?.emergency 
                      ? "rgba(255,255,255,0.1)" 
                      : "linear-gradient(135deg, #f87171, #ef4444)",
                    color: lanesRef.current[i]?.emergency ? "rgba(255,255,255,0.5)" : "white",
                    fontSize: "12px",
                    fontWeight: "600"
                  }}
                >
                  🚑 Lane {i + 1}
                </button>
              ))}
            </div>
            {activeEmergencyLanes.length > 0 && (
              <div style={{ marginTop: "12px" }}>
                <p style={{ 
                  margin: "0 0 6px 0", 
                  fontSize: "12px", 
                  color: "#ff6b6b",
                  fontWeight: "600"
                }}>
                  Active Emergency:
                </p>
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  {activeEmergencyLanes.map((laneId) => (
                    <button
                      key={laneId}
                      onClick={() => closeEmergency(laneId)}
                      style={{ 
                        padding: "4px 8px", 
                        border: "none", 
                        borderRadius: "4px", 
                        background: "#ef4444", 
                        color: "white", 
                        cursor: "pointer",
                        fontSize: "11px",
                        fontWeight: "600"
                      }}
                    >
                      ✕ Lane {laneId + 1}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        
        <div style={{ flex: "1" }}>
          <h2 style={{ 
            margin: "0 0 20px 0", 
            fontSize: "28px", 
            color: "#ffffff",
            fontWeight: "bold",
            textAlign: "center",
            textShadow: "0 2px 4px rgba(0,0,0,0.3)"
          }}>
            🚦 Live Traffic Monitor
          </h2>
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} style={{ 
                background: "linear-gradient(145deg, rgba(255,255,255,0.1), rgba(255,255,255,0.05))", 
                padding: "12px", 
                borderRadius: "12px", 
                boxShadow: "0 4px 20px rgba(0,0,0,0.2)",
                border: "1px solid rgba(255,255,255,0.2)",
                backdropFilter: "blur(10px)"
              }}>
                <div style={{ 
                  display: "flex", 
                  justifyContent: "space-between", 
                  alignItems: "center",
                  marginBottom: "8px"
                }}>
                  <h3 style={{ 
                    margin: "0", 
                    fontSize: "16px", 
                    color: "#ffffff",
                    fontWeight: "600"
                  }}>
                    Lane {i + 1}
                  </h3>
                  <div style={{
                    padding: "4px 8px",
                    borderRadius: "6px",
                    background: currentSignals[i] === "GREEN" ? "#22c55e" : 
                              currentSignals[i] === "YELLOW" ? "#f59e0b" : "#ef4444",
                    color: "white",
                    fontSize: "11px",
                    fontWeight: "bold"
                  }}>
                    {currentSignals[i]}
                  </div>
                </div>
                <canvas
                  ref={canvasRefs[i]}
                  width={CANVAS_W}
                  height={CANVAS_H}
                  style={{ 
                    border: "2px solid rgba(255,255,255,0.1)", 
                    borderRadius: "8px",
                    background: "linear-gradient(135deg, #1e293b, #334155)",
                    width: "100%",
                    boxShadow: "inset 0 2px 4px rgba(0,0,0,0.2)"
                  }}
                ></canvas>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}