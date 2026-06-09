import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as faceapi from 'face-api.js';
import './App.css';
import './index.css';

// LocalStorage Helper for Biometric Registry
const saveDatabaseToStorage = (db) => {
  try {
    const serialized = db.map(item => ({
      name: item.name,
      descriptor: Array.from(item.descriptor)
    }));
    localStorage.setItem('bio_scan_database', JSON.stringify(serialized));
  } catch (err) {
    console.error("Failed to save registered faces to storage", err);
  }
};

const loadDatabaseFromStorage = () => {
  try {
    const stored = localStorage.getItem('bio_scan_database');
    if (stored) {
      const parsed = JSON.parse(stored);
      return parsed.map(item => ({
        name: item.name,
        descriptor: new Float32Array(item.descriptor)
      }));
    }
  } catch (err) {
    console.error("Failed to load registered faces from storage", err);
  }
  return [];
};

// LocalStorage Helper for Snapshots
const loadSnapshotsFromStorage = () => {
  try {
    const stored = localStorage.getItem('bio_scan_snapshots');
    return stored ? JSON.parse(stored) : [];
  } catch (err) {
    console.error("Failed to load snapshots from storage", err);
  }
  return [];
};

const App = () => {
  // 1. Declare All States First
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [webcamActive, setWebcamActive] = useState(true);
  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  
  const [showBox, setShowBox] = useState(true);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [showExpressions, setShowExpressions] = useState(true);
  const [activeFilter, setActiveFilter] = useState('none'); // none, visor, glasses, cyborg
  const [targetFps, setTargetFps] = useState(15);
  
  const [inferenceLatency, setInferenceLatency] = useState(0);
  const [actualFps, setActualFps] = useState(0);
  const [faceCount, setFaceCount] = useState(0);
  
  const [expressions, setExpressions] = useState({
    neutral: 0,
    happy: 0,
    sad: 0,
    angry: 0,
    fearful: 0,
    disgusted: 0,
    surprised: 0
  });

  const [registeredFaces, setRegisteredFaces] = useState([]);
  const [registerName, setRegisterName] = useState('');
  const [snapshots, setSnapshots] = useState([]);

  // 2. Declare All Refs
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const requestRef = useRef(null);
  const activeStreamRef = useRef(null);
  
  const lastDetectionTimeRef = useRef(0);
  const lastBeepTimeRef = useRef(0);
  const prevRecognizedNamesRef = useRef(new Set());
  const lastDetectionsRef = useRef([]);
  
  const fpsCountRef = useRef(0);
  const fpsIntervalStartRef = useRef(0);

  // Synced refs for the stable loop
  const showBoxRef = useRef(showBox);
  const showLandmarksRef = useRef(showLandmarks);
  const showExpressionsRef = useRef(showExpressions);
  const activeFilterRef = useRef(activeFilter);
  const targetFpsRef = useRef(targetFps);
  const registeredFacesRef = useRef(registeredFaces);
  const modelsLoadedRef = useRef(modelsLoaded);

  // 3. Keep Refs Synchronized on State Changes
  useEffect(() => { showBoxRef.current = showBox; }, [showBox]);
  useEffect(() => { showLandmarksRef.current = showLandmarks; }, [showLandmarks]);
  useEffect(() => { showExpressionsRef.current = showExpressions; }, [showExpressions]);
  useEffect(() => { activeFilterRef.current = activeFilter; }, [activeFilter]);
  useEffect(() => { targetFpsRef.current = targetFps; }, [targetFps]);
  useEffect(() => { registeredFacesRef.current = registeredFaces; }, [registeredFaces]);
  useEffect(() => { modelsLoadedRef.current = modelsLoaded; }, [modelsLoaded]);

  // 4. Web Audio Synthesizer
  const playBiometricSound = (type) => {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      const ctx = new AudioContext();
      
      if (type === 'beep') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        
        osc.type = 'sine';
        osc.frequency.setValueAtTime(900, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(1800, ctx.currentTime + 0.08);
        
        gain.gain.setValueAtTime(0.04, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
        
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.08);
      } else if (type === 'success') {
        const now = ctx.currentTime;
        const notes = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6
        notes.forEach((freq, index) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.connect(gain);
          gain.connect(ctx.destination);
          
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + index * 0.06);
          
          gain.gain.setValueAtTime(0, now);
          gain.gain.linearRampToValueAtTime(0.04, now + index * 0.06 + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.001, now + index * 0.06 + 0.18);
          
          osc.start(now + index * 0.06);
          osc.stop(now + index * 0.06 + 0.2);
        });
      } else if (type === 'shutter') {
        const bufferSize = ctx.sampleRate * 0.08;
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        
        const noise = ctx.createBufferSource();
        noise.buffer = buffer;
        
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1200;
        
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
        
        noise.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        
        noise.start(ctx.currentTime);
        noise.stop(ctx.currentTime + 0.08);
      }
    } catch (err) {
      // Audio context might fail to initialize if user hasn't interacted with page yet
    }
  };

  // 5. Load face-api models & Devices
  const loadModels = useCallback(() => {
    const modelBasePath = `${process.env.PUBLIC_URL}/models`;
    
    Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(modelBasePath),
      faceapi.nets.faceLandmark68Net.loadFromUri(modelBasePath),
      faceapi.nets.faceRecognitionNet.loadFromUri(modelBasePath),
      faceapi.nets.faceExpressionNet.loadFromUri(modelBasePath),
    ])
    .then(() => {
      setModelsLoaded(true);
    })
    .catch((error) => {
      console.error(`Failed to load face-api models from ${modelBasePath}. Ensure the model files reside under public/models.`, error);
    });
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      const initialStream = await navigator.mediaDevices.getUserMedia({ video: true });
      initialStream.getTracks().forEach(track => track.stop());
      
      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = allDevices.filter(d => d.kind === 'videoinput');
      setDevices(videoDevices);
      
      if (videoDevices.length > 0) {
        setSelectedDeviceId(videoDevices[0].deviceId);
      }
    } catch (err) {
      console.warn("Camera enumeration failed. Using default video source.", err);
    }
  }, []);

  // 6. Manage webcam stream
  const startVideo = useCallback(async () => {
    if (activeStreamRef.current) {
      activeStreamRef.current.getTracks().forEach(track => track.stop());
      activeStreamRef.current = null;
    }

    if (!webcamActive) {
      if (videoRef.current) videoRef.current.srcObject = null;
      return;
    }

    const constraints = {
      video: selectedDeviceId 
        ? { deviceId: { exact: selectedDeviceId }, width: { ideal: 640 }, height: { ideal: 480 } }
        : { width: { ideal: 640 }, height: { ideal: 480 } }
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      activeStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      console.error("Failed to access camera", err);
      setWebcamActive(false);
    }
  }, [selectedDeviceId, webcamActive]);

  // 7. Calculate actual FPS
  const updateFpsCounter = () => {
    const now = performance.now();
    if (fpsIntervalStartRef.current === 0) {
      fpsIntervalStartRef.current = now;
    }
    const elapsed = now - fpsIntervalStartRef.current;
    
    if (elapsed >= 1000) {
      setActualFps(Math.round((fpsCountRef.current * 1000) / elapsed));
      fpsCountRef.current = 0;
      fpsIntervalStartRef.current = now;
    } else {
      fpsCountRef.current += 1;
    }
  };

  // 8. Custom Drawing: Cybersecurity HUD Bounding Box
  const drawCustomBox = (ctx, box, name, canvasWidth) => {
    const x = canvasWidth - box.x - box.width;
    const y = box.y;
    const width = box.width;
    const height = box.height;
    
    ctx.strokeStyle = name !== 'unknown' ? '#00f2fe' : 'rgba(0, 242, 254, 0.8)';
    ctx.lineWidth = name !== 'unknown' ? 3 : 2;
    ctx.shadowColor = name !== 'unknown' ? '#00f2fe' : 'rgba(0, 242, 254, 0.4)';
    ctx.shadowBlur = name !== 'unknown' ? 12 : 6;
    
    const len = Math.min(width, height) * 0.16; // Corner bracket length

    // Draw futuristic corner brackets
    ctx.beginPath();
    ctx.moveTo(x + len, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + len);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x + width - len, y);
    ctx.lineTo(x + width, y);
    ctx.lineTo(x + width, y + len);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x + len, y + height);
    ctx.lineTo(x, y + height);
    ctx.lineTo(x, y + height - len);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x + width - len, y + height);
    ctx.lineTo(x + width, y + height);
    ctx.lineTo(x + width, y + height - len);
    ctx.stroke();

    ctx.shadowBlur = 0; // Reset shadow

    // Sub-Label Bar
    ctx.fillStyle = name !== 'unknown' ? 'rgba(0, 242, 254, 0.22)' : 'rgba(13, 18, 34, 0.75)';
    ctx.strokeStyle = 'rgba(0, 242, 254, 0.4)';
    ctx.lineWidth = 1;
    
    const labelHeight = 22;
    const labelWidth = Math.max(130, width * 0.65);
    const ly = y - labelHeight - 5;

    ctx.beginPath();
    ctx.moveTo(x, ly);
    ctx.lineTo(x + labelWidth - 8, ly);
    ctx.lineTo(x + labelWidth, ly + labelHeight);
    ctx.lineTo(x, ly + labelHeight);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Text Display
    ctx.font = "bold 11px 'Share Tech Mono'";
    ctx.fillStyle = '#ffffff';
    const nameLabel = name !== 'unknown' ? `MATCH: ${name}` : 'BIO_UNKNOWN';
    ctx.fillText(nameLabel.toUpperCase(), x + 8, ly + 14);
  };

  // Custom Drawing: Biometric Landmark Web Mesh
  const drawCustomLandmarks = (ctx, landmarks, canvasWidth) => {
    const positions = landmarks.positions.map(p => ({
      x: canvasWidth - p.x,
      y: p.y
    }));
    
    ctx.fillStyle = 'rgba(0, 242, 254, 0.8)';
    ctx.strokeStyle = 'rgba(157, 78, 221, 0.3)';
    ctx.lineWidth = 1;

    const drawLinePath = (indices, close = false) => {
      ctx.beginPath();
      ctx.moveTo(positions[indices[0]].x, positions[indices[0]].y);
      for (let i = 1; i < indices.length; i++) {
        ctx.lineTo(positions[indices[i]].x, positions[indices[i]].y);
      }
      if (close) ctx.closePath();
      ctx.stroke();
    };

    // Landmark lines to form structural grids
    drawLinePath([...Array(17).keys()]); // Jaw
    drawLinePath([17, 18, 19, 20, 21]); // Left Eyebrow
    drawLinePath([22, 23, 24, 25, 26]); // Right Eyebrow
    drawLinePath([27, 28, 29, 30]); // Nose Bridge
    drawLinePath([31, 32, 33, 34, 35]); // Nose Bottom
    drawLinePath([36, 37, 38, 39, 40, 41], true); // Left Eye
    drawLinePath([42, 43, 44, 45, 46, 47], true); // Right Eye
    drawLinePath([48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59], true); // Outer Lips
    drawLinePath([60, 61, 62, 63, 64, 65, 66, 67], true); // Inner Lips

    // Plot nodes
    positions.forEach(p => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.8, 0, 2 * Math.PI);
      ctx.fill();
    });
  };

  // Custom Drawing: Bounding box text overlay for dominant expression
  const drawExpressionsOverlay = (ctx, box, exprs, canvasWidth) => {
    const x = canvasWidth - box.x - box.width;
    const y = box.y;
    const height = box.height;
    
    // Find highest scoring emotion
    let dominant = 'neutral';
    let maxVal = 0;
    Object.entries(exprs).forEach(([name, val]) => {
      if (val > maxVal) {
        maxVal = val;
        dominant = name;
      }
    });

    if (maxVal > 0.4) {
      ctx.font = "bold 10px 'Share Tech Mono'";
      ctx.fillStyle = '#9d4edd';
      ctx.fillText(`EMOTION: ${dominant.toUpperCase()} (${Math.round(maxVal * 100)}%)`, x, y + height + 15);
    }
  };

  // Custom Drawing: Futuristic overlay masks
  const drawBiometricFilter = (ctx, landmarks, filter, canvasWidth) => {
    const mirrorPoints = (pts) => pts.map(p => ({ x: canvasWidth - p.x, y: p.y }));
    const leftEye = mirrorPoints(landmarks.getLeftEye());
    const rightEye = mirrorPoints(landmarks.getRightEye());

    const getCenter = (pts) => {
      let sx = 0, sy = 0;
      pts.forEach(p => { sx += p.x; sy += p.y; });
      return { x: sx / pts.length, y: sy / pts.length };
    };

    let leftCenter = getCenter(leftEye);
    let rightCenter = getCenter(rightEye);
    
    // Ensure leftCenter is always screen-left (lower X value)
    if (leftCenter.x > rightCenter.x) {
      const temp = leftCenter;
      leftCenter = rightCenter;
      rightCenter = temp;
    }
    
    const dx = rightCenter.x - leftCenter.x;
    const dy = rightCenter.y - leftCenter.y;
    const dist = Math.sqrt(dx * dx + dy * dy);

    ctx.save();

    if (filter === 'glasses') {
      const radius = dist * 0.38;
      ctx.strokeStyle = '#00f2fe';
      ctx.lineWidth = Math.max(2, dist * 0.05);
      ctx.shadowColor = '#00f2fe';
      ctx.shadowBlur = 10;

      ctx.beginPath();
      ctx.arc(leftCenter.x, leftCenter.y, radius, 0, 2 * Math.PI);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(rightCenter.x, rightCenter.y, radius, 0, 2 * Math.PI);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(leftCenter.x + radius, leftCenter.y);
      ctx.lineTo(rightCenter.x - radius, rightCenter.y);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(leftCenter.x - radius, leftCenter.y);
      ctx.lineTo(leftCenter.x - radius - dist * 0.25, leftCenter.y - dist * 0.08);
      ctx.moveTo(rightCenter.x + radius, rightCenter.y);
      ctx.lineTo(rightCenter.x + radius + dist * 0.25, rightCenter.y - dist * 0.08);
      ctx.stroke();

    } else if (filter === 'visor') {
      const allEyePoints = [...leftEye, ...rightEye];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      allEyePoints.forEach(p => {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      });

      const width = maxX - minX;
      const height = maxY - minY;
      const padX = width * 0.3;
      const padY = height * 1.6;

      const vx = minX - padX;
      const vy = minY - padY;
      const vw = width + padX * 2;
      const vh = height + padY * 2;

      ctx.fillStyle = 'rgba(157, 78, 221, 0.45)';
      ctx.strokeStyle = '#9d4edd';
      ctx.lineWidth = 2;
      ctx.shadowColor = '#9d4edd';
      ctx.shadowBlur = 12;

      ctx.beginPath();
      ctx.moveTo(vx, vy + vh * 0.25);
      ctx.lineTo(vx + vw * 0.1, vy);
      ctx.lineTo(vx + vw * 0.9, vy);
      ctx.lineTo(vx + vw, vy + vh * 0.25);
      ctx.lineTo(vx + vw, vy + vh * 0.75);
      ctx.lineTo(vx + vw * 0.85, vh + vy);
      ctx.lineTo(vx + vw * 0.15, vh + vy);
      ctx.lineTo(vx, vy + vh * 0.75);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#00f2fe';
      ctx.lineWidth = 1;
      ctx.shadowColor = '#00f2fe';
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.moveTo(vx + vw * 0.08, vy + vh * 0.5);
      ctx.lineTo(vx + vw * 0.92, vy + vh * 0.5);
      ctx.stroke();

      ctx.fillStyle = '#00f2fe';
      ctx.font = "8px 'Share Tech Mono'";
      ctx.fillText("BIO_FEED: OK", vx + vw * 0.12, vy + vh * 0.35);
      ctx.fillText("ANALYZING...", vx + vw * 0.12, vy + vh * 0.75);

    } else if (filter === 'cyborg') {
      const radius = dist * 0.45;
      ctx.strokeStyle = '#ff3333';
      ctx.shadowColor = '#ff3333';
      ctx.shadowBlur = 12;
      ctx.lineWidth = 2;

      ctx.beginPath();
      ctx.arc(leftCenter.x, leftCenter.y, radius, 0, 2 * Math.PI);
      ctx.stroke();

      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(leftCenter.x, leftCenter.y, radius * 0.7, 0, 2 * Math.PI);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(leftCenter.x - radius - 4, leftCenter.y);
      ctx.lineTo(leftCenter.x + radius + 4, leftCenter.y);
      ctx.moveTo(leftCenter.x, leftCenter.y - radius - 4);
      ctx.lineTo(leftCenter.x, leftCenter.y + radius + 4);
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 51, 51, 0.75)';
      ctx.beginPath();
      ctx.arc(leftCenter.x, leftCenter.y, radius * 0.25, 0, 2 * Math.PI);
      ctx.fill();

      ctx.font = "8px 'Share Tech Mono'";
      ctx.fillStyle = '#ff3333';
      ctx.fillText("LOCK_ON", leftCenter.x + radius + 8, leftCenter.y - 4);
    }

    ctx.restore();
  };

  // The main detection and render frame loop - wrapped in useCallback for stability
  const detectFrame = useCallback(async () => {
    if (!videoRef.current || videoRef.current.readyState < 2 || !canvasRef.current || !modelsLoadedRef.current) {
      requestRef.current = requestAnimationFrame(detectFrame);
      return;
    }

    const video = videoRef.current;
    const canvas = canvasRef.current;

    // Set canvas dimensions to match video stream's actual size
    if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }

    const now = performance.now();
    const elapsed = now - lastDetectionTimeRef.current;
    const interval = 1000 / targetFpsRef.current; // Limit FPS to keep CPU cool

    if (elapsed >= interval) {
      lastDetectionTimeRef.current = now;
      const startTime = performance.now();

      // Detect face landmarks, expressions, descriptors
      const detections = await faceapi.detectAllFaces(
        video, 
        new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 })
      )
      .withFaceLandmarks()
      .withFaceExpressions()
      .withFaceDescriptors();

      const endTime = performance.now();
      setInferenceLatency(Math.round(endTime - startTime));
      setFaceCount(detections.length);
      
      // Store detections in ref for registration forms
      lastDetectionsRef.current = detections;

      // Update expressions if faces are detected
      if (detections.length > 0) {
        const liveExpr = detections[0].expressions;
        setExpressions({
          neutral: liveExpr.neutral || 0,
          happy: liveExpr.happy || 0,
          sad: liveExpr.sad || 0,
          angry: liveExpr.angry || 0,
          fearful: liveExpr.fearful || 0,
          disgusted: liveExpr.disgusted || 0,
          surprised: liveExpr.surprised || 0
        });
      }

      // Draw overlay frame
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Setup face matching if registry is populated
      let faceMatcher = null;
      if (registeredFacesRef.current.length > 0) {
        const labeledDescriptors = registeredFacesRef.current.map(item => 
          new faceapi.LabeledFaceDescriptors(item.name, [item.descriptor])
        );
        faceMatcher = new faceapi.FaceMatcher(labeledDescriptors, 0.6);
      }

      const resizedDetections = faceapi.resizeResults(detections, {
        width: canvas.width,
        height: canvas.height
      });

      const currentNamesInFrame = new Set();

      resizedDetections.forEach(detection => {
        const box = detection.box || (detection.detection ? detection.detection.box : null);
        if (!box) return;
        
        // Find registered matches
        let name = 'unknown';
        if (faceMatcher && detection.descriptor) {
          const match = faceMatcher.findBestMatch(detection.descriptor);
          name = match.label;
          if (name !== 'unknown') {
            currentNamesInFrame.add(name);
          }
        }

        // Draw Bounding box
        if (showBoxRef.current) {
          drawCustomBox(ctx, box, name, canvas.width);
        }

        // Draw Landmarks
        if (showLandmarksRef.current && detection.landmarks) {
          drawCustomLandmarks(ctx, detection.landmarks, canvas.width);
        }

        // Draw Expressions overlay
        if (showExpressionsRef.current && detection.expressions) {
          drawExpressionsOverlay(ctx, box, detection.expressions, canvas.width);
        }

        // Draw custom tech filters
        if (activeFilterRef.current !== 'none' && detection.landmarks) {
          drawBiometricFilter(ctx, detection.landmarks, activeFilterRef.current, canvas.width);
        }
      });

      // Sound notification trigger for new biometric matches
      if (currentNamesInFrame.size > 0) {
        let hasNewFace = false;
        currentNamesInFrame.forEach(name => {
          if (!prevRecognizedNamesRef.current.has(name)) {
            hasNewFace = true;
          }
        });

        // Throttle beeps to avoid sound spam (min 1.2s between beeps)
        if (hasNewFace && (now - lastBeepTimeRef.current > 1200)) {
          playBiometricSound('beep');
          lastBeepTimeRef.current = now;
        }
      }
      prevRecognizedNamesRef.current = currentNamesInFrame;
    }

    updateFpsCounter();
    requestRef.current = requestAnimationFrame(detectFrame);
  }, []);

  // 9. Initial Boot Setup
  useEffect(() => {
    loadModels();
    loadDevices();
    setRegisteredFaces(loadDatabaseFromStorage());
    setSnapshots(loadSnapshotsFromStorage());
    fpsIntervalStartRef.current = performance.now();
    
    return () => {
      if (activeStreamRef.current) {
        activeStreamRef.current.getTracks().forEach(track => track.stop());
      }
      if (requestRef.current) {
        cancelAnimationFrame(requestRef.current);
      }
    };
  }, [loadModels, loadDevices]);

  // 10. Start and stop camera loop based on state
  useEffect(() => {
    startVideo();
  }, [startVideo]);

  // 11. Run main frame loop
  useEffect(() => {
    if (modelsLoaded && webcamActive) {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
      requestRef.current = requestAnimationFrame(detectFrame);
    } else {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    }
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [modelsLoaded, webcamActive, detectFrame]);

  // Register Face Action
  const handleRegisterFace = (e) => {
    e.preventDefault();
    if (!registerName.trim()) {
      alert("Please enter a subject name.");
      return;
    }

    const currentDetections = lastDetectionsRef.current;
    if (currentDetections.length === 0) {
      alert("Registration failed: No face detected. Adjust lighting and face the camera.");
      return;
    }

    // Capture largest/first face descriptor
    const descriptor = currentDetections[0].descriptor;
    if (!descriptor) {
      alert("Registration failed: Biometric descriptor was not initialized.");
      return;
    }

    const newFace = {
      name: registerName.trim(),
      descriptor: descriptor
    };

    const updated = [...registeredFaces, newFace];
    setRegisteredFaces(updated);
    saveDatabaseToStorage(updated);
    setRegisterName('');
    
    playBiometricSound('success');
  };

  // Delete Face from Registry
  const handleDeleteFace = (indexToDelete) => {
    const updated = registeredFaces.filter((_, i) => i !== indexToDelete);
    setRegisteredFaces(updated);
    saveDatabaseToStorage(updated);
  };

  // Capture Screenshot of Feed + Overlay combined
  const captureSnapshot = () => {
    if (!videoRef.current || !canvasRef.current) return;

    playBiometricSound('shutter');

    const video = videoRef.current;
    const overlayCanvas = canvasRef.current;

    // Create a physical snapshot canvas matching actual video feed sizes
    const snapCanvas = document.createElement('canvas');
    const width = video.videoWidth || 640;
    const height = video.videoHeight || 480;
    snapCanvas.width = width;
    snapCanvas.height = height;

    const ctx = snapCanvas.getContext('2d');

    // We mirror the video to match what users see on screen
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, width, height);

    // Restore to normal transform to draw the canvas overlay as is (unmirrored overlay with mirrored coordinates)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(overlayCanvas, 0, 0, width, height);

    const dataUri = snapCanvas.toDataURL('image/jpeg', 0.85);
    const newSnapshot = {
      id: Date.now(),
      dataUri,
      time: new Date().toLocaleTimeString()
    };

    const updated = [newSnapshot, ...snapshots].slice(0, 12);
    setSnapshots(updated);
    localStorage.setItem('bio_scan_snapshots', JSON.stringify(updated));
  };

  // Delete Snapshot
  const handleDeleteSnapshot = (idToDelete) => {
    const updated = snapshots.filter(s => s.id !== idToDelete);
    setSnapshots(updated);
    localStorage.setItem('bio_scan_snapshots', JSON.stringify(updated));
  };

  // Download Snapshot
  const handleDownloadSnapshot = (dataUri, time) => {
    const link = document.createElement('a');
    link.href = dataUri;
    link.download = `bioscan_snap_${time.replace(/:/g, '-')}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <>
      {/* Models Loader Screen */}
      {!modelsLoaded && (
        <div className="loader-overlay">
          <div className="loader-logo">
            <div className="loader-spinner"></div>
            <span>BIOSCAN AI</span>
          </div>
          <div className="loader-text">Compiling Biometric Neural Networks...</div>
        </div>
      )}

      <div className="app-container">
        {/* Top Header */}
        <header className="app-header">
          <div className="app-title-group">
            <h1>BIOSCAN AI</h1>
            <div className="app-subtitle">Federal Biometric Face Recognition System</div>
          </div>
          <div className="system-status">
            <div className={`status-indicator ${modelsLoaded ? 'ready' : 'loading'}`}>
              {modelsLoaded ? 'ready' : 'syncing models'}
            </div>
          </div>
        </header>

        {/* Dashboard Grid */}
        <div className="dashboard-grid">
          
          {/* Left Panel: Settings / Controls */}
          <aside className="glass-card">
            <div className="card-title">
              <span>System Controls</span>
              <span style={{ fontSize: '0.7rem', color: '#00f2fe' }}>v1.0.3</span>
            </div>

            {/* Webcam selector */}
            <div className="control-group">
              <label className="control-label">Webcam Device</label>
              <select 
                className="select-input"
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                disabled={!webcamActive}
              >
                {devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${devices.indexOf(d) + 1}`}
                  </option>
                ))}
              </select>
            </div>

            {/* Toggle Webcam */}
            <div className="toggle-item">
              <span>Webcam Stream</span>
              <label className="switch">
                <input 
                  type="checkbox" 
                  checked={webcamActive} 
                  onChange={(e) => setWebcamActive(e.target.checked)} 
                />
                <span className="slider"></span>
              </label>
            </div>

            <hr style={{ border: '0', borderBottom: '1px solid rgba(255, 255, 255, 0.08)' }} />

            {/* View Layer Toggles */}
            <div className="control-group">
              <label className="control-label">View Overlays</label>
              
              <div className="toggle-item">
                <span>Overlay Bounding Box</span>
                <label className="switch">
                  <input 
                    type="checkbox" 
                    checked={showBox} 
                    onChange={(e) => setShowBox(e.target.checked)} 
                  />
                  <span className="slider"></span>
                </label>
              </div>

              <div className="toggle-item">
                <span>Landmark Mesh Grid</span>
                <label className="switch">
                  <input 
                    type="checkbox" 
                    checked={showLandmarks} 
                    onChange={(e) => setShowLandmarks(e.target.checked)} 
                  />
                  <span className="slider"></span>
                </label>
              </div>

              <div className="toggle-item">
                <span>Dominant Expression text</span>
                <label className="switch">
                  <input 
                    type="checkbox" 
                    checked={showExpressions} 
                    onChange={(e) => setShowExpressions(e.target.checked)} 
                  />
                  <span className="slider"></span>
                </label>
              </div>
            </div>

            <hr style={{ border: '0', borderBottom: '1px solid rgba(255, 255, 255, 0.08)' }} />

            {/* Custom SVG/Canvas Filters */}
            <div className="control-group">
              <label className="control-label">Active HUD Filter</label>
              <select
                className="select-input"
                value={activeFilter}
                onChange={(e) => setActiveFilter(e.target.value)}
              >
                <option value="none">None / Standard</option>
                <option value="visor">Cyberpunk Visor</option>
                <option value="glasses">Neon Sunglasses</option>
                <option value="cyborg">Cyborg Retina</option>
              </select>
            </div>

            {/* Target FPS Throttle */}
            <div className="control-group">
              <label className="control-label">Max Detection Rate</label>
              <input 
                type="range" 
                min="1" 
                max="30" 
                value={targetFps} 
                className="slider-input"
                onChange={(e) => setTargetFps(parseInt(e.target.value))}
              />
              <div className="slider-val">
                <span>1 FPS</span>
                <span>{targetFps} FPS</span>
                <span>30 FPS</span>
              </div>
            </div>

            {/* Capture action button */}
            <button 
              className="btn-secondary" 
              onClick={captureSnapshot}
              disabled={!webcamActive || faceCount === 0}
              style={{ marginTop: 'auto' }}
            >
              <svg width="16" height="16" fill="currentColor" viewBox="0 0 16 16" style={{ marginRight: '4px' }}>
                <path d="M15 12a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h1.172a3 3 0 0 0 2.12-.879l.83-.828A1 1 0 0 1 6.827 3h2.344a1 1 0 0 1 .707.293l.828.828A3 3 0 0 0 12.828 5H14a1 1 0 0 1 1 1v6zM2 4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-1.172a2 2 0 0 1-1.414-.586l-.828-.828A2 2 0 0 0 9.172 2H6.828a2 2 0 0 0-1.414.586l-.828.828A2 2 0 0 1 3.172 4H2z"/>
                <path d="M8 11a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5zm0 1a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"/>
              </svg>
              Save Snapshot
            </button>
          </aside>

          {/* Center Panel: Main feed viewport */}
          <main className="glass-card feed-card">
            <div className="card-title" style={{ width: '100%' }}>
              <span>Live Biometric Feed</span>
              {webcamActive && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ width: '8px', height: '8px', backgroundColor: '#00f2fe', borderRadius: '50%', boxShadow: '0 0 6px #00f2fe' }}></span>
                  <span style={{ fontSize: '0.7rem', color: '#8a99ad', fontFamily: 'var(--font-mono)' }}>LIVE TRANSMISSION</span>
                </div>
              )}
            </div>

            <div className={`viewport-wrapper ${faceCount > 0 ? 'scanner-active' : ''}`}>
              <video 
                ref={videoRef}
                className="feed-video"
                autoPlay
                playsInline
                muted
              />
              <canvas 
                ref={canvasRef}
                className="feed-canvas"
              />
              <div className="scanner-line"></div>
              
              {!webcamActive && (
                <div style={{ position: 'absolute', color: 'var(--text-muted)', textAlign: 'center', zIndex: 10 }}>
                  <svg width="48" height="48" fill="currentColor" viewBox="0 0 16 16" style={{ marginBottom: '10px', opacity: 0.5 }}>
                    <path d="M10.97 4.97a.75.75 0 0 1 1.07 1.05l-3.99 4.99a.75.75 0 0 1-1.08.02L4.324 8.384a.75.75 0 1 1 1.06-1.06l2.094 2.093 3.473-4.425a.267.267 0 0 1 .02-.022z"/>
                  </svg>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.85rem' }}>WEBCAM DEACTIVATED</div>
                </div>
              )}
            </div>

            {/* Telemetry rows */}
            <div className="telemetry-row">
              <div className="telemetry-item">
                <span className="telemetry-label">Inference Latency</span>
                <span className="telemetry-value">{webcamActive ? `${inferenceLatency} ms` : 'N/A'}</span>
              </div>
              <div className="telemetry-item" style={{ borderLeft: '1px solid rgba(255,255,255,0.08)', borderRight: '1px solid rgba(255,255,255,0.08)', padding: '0 2rem' }}>
                <span className="telemetry-label">Stream Rate</span>
                <span className="telemetry-value">{webcamActive ? `${actualFps} FPS` : 'N/A'}</span>
              </div>
              <div className="telemetry-item">
                <span className="telemetry-label">Detections</span>
                <span className="telemetry-value">{webcamActive ? faceCount : 0}</span>
              </div>
            </div>
          </main>

          {/* Right Panel: Analytics & Registry Database */}
          <aside className="glass-card" style={{ gap: '1.5rem' }}>
            
            {/* Expression Analytics */}
            <div className="analytics-section">
              <div className="card-title">
                <span>Expression analytics</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                {Object.entries(expressions).map(([name, value]) => (
                  <div key={name} className="expression-bar-wrapper">
                    <div className="expression-header">
                      <span className="expression-name">{name}</span>
                      <span className="expression-percentage">{Math.round(value * 100)}%</span>
                    </div>
                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${Math.round(value * 100)}%` }}></div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Biometric face database */}
            <div className="analytics-section">
              <div className="card-title">
                <span>Biometric Registry</span>
                <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                  ({registeredFaces.length} profiles)
                </span>
              </div>
              
              <form onSubmit={handleRegisterFace} className="database-form">
                <input 
                  type="text" 
                  className="text-input"
                  placeholder="Subject Name..."
                  value={registerName}
                  onChange={(e) => setRegisterName(e.target.value)}
                  disabled={faceCount === 0 || !webcamActive}
                />
                <button 
                  type="submit" 
                  className="btn-primary" 
                  disabled={faceCount === 0 || !webcamActive}
                >
                  Register
                </button>
              </form>

              <div className="registry-list">
                {registeredFaces.length === 0 ? (
                  <div className="empty-text">No biometric prints in database</div>
                ) : (
                  registeredFaces.map((item, idx) => (
                    <div key={idx} className="registry-item">
                      <span className="registry-name-tag">{item.name}</span>
                      <button className="registry-delete" onClick={() => handleDeleteFace(idx)}>
                        Delete
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Saved snapshots gallery */}
            <div className="analytics-section" style={{ marginTop: 'auto' }}>
              <div className="card-title">
                <span>Snapshot Gallery</span>
              </div>
              {snapshots.length === 0 ? (
                <div className="empty-text">No snapshots saved</div>
              ) : (
                <div className="snapshots-grid">
                  {snapshots.map((snap) => (
                    <div key={snap.id} className="snapshot-container">
                      <img src={snap.dataUri} alt={`Snap ${snap.time}`} className="snapshot-img" />
                      <div className="snapshot-actions">
                        <button className="snapshot-btn" onClick={() => handleDownloadSnapshot(snap.dataUri, snap.time)}>
                          ↓
                        </button>
                        <button className="snapshot-btn" style={{ color: '#ff4d4d' }} onClick={() => handleDeleteSnapshot(snap.id)}>
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

          </aside>
        </div>
      </div>
    </>
  );
};

export default App;