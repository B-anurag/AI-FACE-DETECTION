import { useEffect, useRef } from 'react';
import * as faceapi from 'face-api.js';
import './App.css';
import React from 'react';
import './index.css';

const App = () => {
  const videoRef = useRef();
  const canvasRef = useRef();
   const detectionIntervalRef = useRef(null);

  useEffect(() => {
      startVideo();
      loadModels();

      return () => {
         if (detectionIntervalRef.current) {
            clearInterval(detectionIntervalRef.current);
         }

         if (videoRef.current && videoRef.current.srcObject) {
            const stream = videoRef.current.srcObject;
            stream.getTracks().forEach((track) => track.stop());
         }
      };
   }, []);

const loadModels = () => {
    const modelBasePath = `${process.env.PUBLIC_URL}/models`;

    Promise.all([
       faceapi.nets.tinyFaceDetector.loadFromUri(modelBasePath),
       faceapi.nets.faceLandmark68Net.loadFromUri(modelBasePath),
       faceapi.nets.faceRecognitionNet.loadFromUri(modelBasePath),
       faceapi.nets.faceExpressionNet.loadFromUri(modelBasePath),
    ])
    .then(() => {
      faceDetection();
    })
    .catch((error) => {
      console.error(
         `Failed to load face-api models from ${modelBasePath}. Put model files under public/models.`,
         error
      );
    });
};

// const faceDetection = async () => {
//    const detections = await faceapi.detectAllFaces 
//        (videoRef.current, new faceapi.TinyFaceDetectorOptions())
//         .withFaceLandmarks()
//         .withFaceExpressions();
//    console.log(detections);
// }
const startVideo = () => {
   navigator.mediaDevices.getUserMedia({ video: true    })
   .then((currentStream) => {
           videoRef.current.srcObject = currentStream;
        }).catch((err) => {
           console.error(err)
   });
}

const faceDetection = async () => {
    detectionIntervalRef.current = setInterval(async() => {
    if (!videoRef.current || videoRef.current.readyState < 2) {
      return;
    }

   const detections = await faceapi.detectAllFaces
         (videoRef.current,new faceapi.TinyFaceDetectorOptions())
          .withFaceLandmarks()
          .withFaceExpressions();

if (!canvasRef.current) {
   return;
}

const context = canvasRef.current.getContext('2d');
context.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);

faceapi.matchDimensions(canvasRef.current, {
  width: 940,
  height: 650,
})
const resized = faceapi.resizeResults(detections, {
  width: 940,
  height: 650,
});
// to draw the detection onto the detected face i.e the box
faceapi.draw.drawDetections(canvasRef.current, resized);
//to draw the the points onto the detected face
faceapi.draw.drawFaceLandmarks(canvasRef.current, resized);
//to analyze and output the current expression by the detected face
faceapi.draw.drawFaceExpressions(canvasRef.current, resized);
}, 1000);
};

return (
  <div  className="app">
    <h1> AI FACE DETECTION</h1>
    <div className='app__video'> 
       <video crossOrigin='anonymous' ref={videoRef} autoPlay >
       </video>
    </div> 
    <canvas ref={canvasRef} width="940" height="650"
     className='app__canvas' />
</div>
)
};
export default App;