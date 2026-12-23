// Rebuild web/vendor/three-lite.js (outside the repo, needs npm):
//   npm i three@0.188.0 esbuild && npx esbuild three-entry.js --bundle --minify --format=iife --global-name=SC3D --legal-comments=none --outfile=three-lite.js
// then put the license line from the current file back on top.
// The pieces of three.js the 3D truck viewer uses, bundled into one offline script (window.SC3D).
export { WebGLRenderer, Scene, PerspectiveCamera, OrthographicCamera, Group, Mesh, BufferGeometry, BufferAttribute,
  InterleavedBuffer, InterleavedBufferAttribute, MeshPhysicalMaterial, MeshBasicMaterial, ShaderMaterial, PlaneGeometry,
  Texture, DataTexture, PMREMGenerator, Color, ACESFilmicToneMapping, NeutralToneMapping, SRGBColorSpace, NoColorSpace,
  DirectionalLight, Vector3, Box3, Sphere, WebGLRenderTarget, RGBAFormat, UnsignedByteType, LinearFilter,
  LinearMipmapLinearFilter, Scene as Stage, BoxGeometry, MeshStandardMaterial } from 'three';
export { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
