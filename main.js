import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Basic setup
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
const renderer = new THREE.WebGLRenderer({
    canvas: document.querySelector('#game-canvas'),
    antialias: true
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(window.devicePixelRatio);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap; // Softer shadows
renderer.outputColorSpace = THREE.SRGBColorSpace; // Correct color output

// Post-processing
let composer, ssaoPass;
composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

ssaoPass = new SSAOPass(scene, camera, window.innerWidth, window.innerHeight);
ssaoPass.kernelRadius = 16;
ssaoPass.minDistance = 0.005;
ssaoPass.maxDistance = 0.1;
composer.addPass(ssaoPass);

const outputPass = new OutputPass();
composer.addPass(outputPass);

// Scene background
// scene.background = new THREE.Color(0x87ceeb); // Will be replaced by skybox
scene.fog = new THREE.Fog(0x87ceeb, 0, 150);

// Game state
let ammo = 10;
const maxAmmo = 10;
let isReloading = false;
const breakableBlocks = []; // Will hold all shootable meshes (targets, barrels, etc.)
const colliders = []; // Will hold walls for collision detection
const targets = []; // Will hold the target groups for animation
const movingTargets = []; // Will hold the moving target groups for animation
const debris = []; // Will hold debris pieces from broken objects
let isAiming = false;
let isSliding = false;
let slideTimer = 0;
const slideDuration = 1.2; // seconds
const slideSpeedBoost = 2.2;
const defaultFov = 75;
const aimFov = 40;

// Badge & Stats System
let isBadgeMenuOpen = false;
const gameStats = {
    totalHits: 0,
    consecutiveHits: 0,
    shotsFired: 0,
    dummyHits: 0
};

const BADGES = {
    'first_hit': {
        title: 'First Step',
        description: 'Hit your first target.',
        unlocked: false,
        icon: '🎯',
        check: (stats) => stats.totalHits >= 1
    },
    'marksman': {
        title: 'Marksman',
        description: 'Hit 10 targets.',
        unlocked: false,
        icon: '🥈',
        check: (stats) => stats.totalHits >= 10
    },
    'sharpshooter': {
        title: 'Sharpshooter',
        description: 'Hit 25 targets.',
        unlocked: false,
        icon: '🥇',
        check: (stats) => stats.totalHits >= 25
    },
    'on_a_roll': {
        title: 'On a Roll',
        description: 'Hit 5 targets in a row.',
        unlocked: false,
        icon: '🔥',
        check: (stats) => stats.consecutiveHits >= 5
    },
    'unstoppable': {
        title: 'Unstoppable',
        description: 'Hit 10 targets in a row.',
        unlocked: false,
        icon: '💥',
        check: (stats) => stats.consecutiveHits >= 10
    },
    'trigger_happy': {
        title: 'Trigger Happy',
        description: 'Fire 50 shots.',
        unlocked: false,
        icon: '🔫',
        check: (stats) => stats.shotsFired >= 50
    },
    'dummy_punisher': {
        title: 'Dummy Punisher',
        description: 'Hit a training dummy.',
        unlocked: false,
        icon: '💪',
        check: (stats) => stats.dummyHits >= 1
    }
};

// Textures & Environment Map
const textureLoader = new THREE.TextureLoader();
const groundTexture = textureLoader.load('ground_texture.png');
groundTexture.wrapS = groundTexture.wrapT = THREE.RepeatWrapping;
groundTexture.repeat.set(100, 100);

const wallTexture = textureLoader.load('wall_texture.png');
wallTexture.wrapS = wallTexture.wrapT = THREE.RepeatWrapping;
wallTexture.repeat.set(50, 25);

const pmremGenerator = new THREE.PMREMGenerator(renderer);
pmremGenerator.compileEquirectangularShader();

textureLoader.load('sky_pano.png', (texture) => {
    texture.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = texture;
    scene.environment = texture;
});

// Models
let barrelModel;
let barricadeModel;
let trainingDummyModel;

// Weapon Bobbing variables
const idleBob = { frequency: 0.8, amplitude: 0.0025 };
const walkBob = { frequency: 10, amplitude: 0.02 };
const runBob = { frequency: 14, amplitude: 0.04 };

// UI Elements
const ammoDisplay = document.getElementById('ammo-display');
const badgeOverlay = document.getElementById('badge-overlay');
const badgeContainer = document.getElementById('badge-container');

function updateAmmoDisplay() {
    if (isReloading) {
        ammoDisplay.textContent = 'Reloading...';
    } else {
        ammoDisplay.textContent = `Ammo: ${ammo} / ${maxAmmo}`;
    }
}

// Badge Functions
function showNotification(message) {
    const notification = document.createElement('div');
    notification.style.position = 'absolute';
    notification.style.top = '20px';
    notification.style.left = '50%';
    notification.style.transform = 'translateX(-50%)';
    notification.style.padding = '10px 20px';
    notification.style.backgroundColor = 'rgba(0, 0, 0, 0.7)';
    notification.style.color = '#ffd700';
    notification.style.border = '1px solid #ffd700';
    notification.style.borderRadius = '5px';
    notification.style.zIndex = '20';
    notification.style.fontFamily = 'monospace';
    notification.style.fontSize = '18px';
    notification.textContent = message;
    document.body.appendChild(notification);

    setTimeout(() => {
        if(document.body.contains(notification)) {
            document.body.removeChild(notification);
        }
    }, 3000);
}

function checkAllBadges() {
    for (const key in BADGES) {
        const badge = BADGES[key];
        if (!badge.unlocked && badge.check(gameStats)) {
            badge.unlocked = true;
            showNotification(`Badge Unlocked: ${badge.title}`);
        }
    }
}

function populateBadgeMenu() {
    badgeContainer.innerHTML = ''; // Clear previous badges
    for (const key in BADGES) {
        const badge = BADGES[key];
        const badgeEl = document.createElement('div');
        badgeEl.classList.add('badge');
        if (badge.unlocked) {
            badgeEl.classList.add('unlocked');
        }

        badgeEl.innerHTML = `
            <div class="badge-icon">${badge.icon}</div>
            <h3>${badge.title}</h3>
            <p>${badge.description}</p>
        `;
        badgeContainer.appendChild(badgeEl);
    }
}

function openBadgeMenu() {
    isBadgeMenuOpen = true;
    badgeOverlay.style.display = 'flex';
    populateBadgeMenu();
    controls.unlock();
}

function closeBadgeMenu() {
    isBadgeMenuOpen = false;
    badgeOverlay.style.display = 'none';
    // Only re-lock if the game isn't paused by the main blocker
    if (blocker.style.display === 'none') {
        controls.lock();
    }
}

// Audio
const audioContext = new (window.AudioContext || window.webkitAudioContext)();
let gunshotBuffer;
let reloadBuffer;
let metalHitBuffer;
let barrelDestroyBuffer;

async function loadSound(url) {
    const response = await fetch(url);
    const arrayBuffer = await response.arrayBuffer();
    return await audioContext.decodeAudioData(arrayBuffer);
}

loadSound('gunshot.mp3').then(buffer => {
    gunshotBuffer = buffer;
});

loadSound('reload.mp3').then(buffer => {
    reloadBuffer = buffer;
});

loadSound('metal_hit.mp3').then(buffer => {
    metalHitBuffer = buffer;
});

loadSound('barrel_destroy.mp3').then(buffer => {
    barrelDestroyBuffer = buffer;
});

function playSound(buffer) {
    if (!buffer) return;
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);
    source.start(0);
}

// Weapon
let pistol, mixer, shootAction, reloadAction;
const pistolGroup = new THREE.Group(); // Group to handle aiming position
let defaultPistolPosition, aimPistolPosition, slidePistolPosition;

const gltfLoader = new GLTFLoader();

// Pre-load additional models
gltfLoader.load('barrel.glb', (gltf) => {
    barrelModel = gltf.scene;
    barrelModel.traverse((child) => {
        if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
        }
    });
});
gltfLoader.load('barricade.glb', (gltf) => {
    barricadeModel = gltf.scene;
    barricadeModel.traverse((child) => {
        if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
        }
    });
});
gltfLoader.load('training_dummy.glb', (gltf) => {
    trainingDummyModel = gltf.scene;
    trainingDummyModel.traverse((child) => {
        if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
        }
    });
});

gltfLoader.load('animated_pistol.glb', (gltf) => {
    pistol = gltf.scene;
    pistol.scale.set(0.025, 0.025, 0.025);
    //pistol.position.set(0.2, -0.2, -0.5); // Position is now controlled by pistolGroup
    pistol.rotation.y = Math.PI;

    pistol.traverse((child) => {
        if (child.isMesh) {
            child.castShadow = true;
        }
    });

    // Set up positions for hip-fire and aiming
    defaultPistolPosition = new THREE.Vector3(0.2, -0.2, -0.5);
    aimPistolPosition = new THREE.Vector3(0, -0.23, -0.4);
    slidePistolPosition = new THREE.Vector3(0.2, -0.4, -0.45); // Lower gun position for sliding

    pistolGroup.position.copy(defaultPistolPosition);
    pistolGroup.add(pistol);
    camera.add(pistolGroup);
    scene.add(camera); // Make sure camera is added to scene

    mixer = new THREE.AnimationMixer(pistol);
    const shootClip = gltf.animations.find(clip => clip.name === 'Shoot');

    if (shootClip) {
        shootAction = mixer.clipAction(shootClip);
        shootAction.setLoop(THREE.LoopOnce);
        shootAction.clampWhenFinished = true;
    } else {
        // Create a procedural recoil animation
        const shootTimes = [0, 0.05, 0.2];
        
        const rotationValues = [0, -0.4, 0];
        const rotationKF = new THREE.KeyframeTrack('.rotation[x]', shootTimes, rotationValues);
        
        const positionValues = [0, 0, 0.05]; // Relative Z movement for recoil
        const positionKF = new THREE.KeyframeTrack('.position[z]', shootTimes, positionValues);

        const recoilClip = new THREE.AnimationClip('recoil', -1, [rotationKF, positionKF]);
        shootAction = mixer.clipAction(recoilClip);
        shootAction.setLoop(THREE.LoopOnce);
    }

    // Create a procedural reload animation
    const reloadTimes = [0, 0.25, 1.25, 1.5];
    const reloadPosValues = [0, -0.6, -0.6, 0]; // Relative Y position for reload
    const reloadPosKF = new THREE.KeyframeTrack('.position[y]', reloadTimes, reloadPosValues);
    const reloadClip = new THREE.AnimationClip('reload', -1, [reloadPosKF]);
    reloadAction = mixer.clipAction(reloadClip);
    reloadAction.setLoop(THREE.LoopOnce);
    reloadAction.clampWhenFinished = true;

    mixer.addEventListener('finished', (e) => {
        if (e.action === reloadAction) {
            isReloading = false;
            ammo = maxAmmo;
            updateAmmoDisplay();
        }
    });
});

// Lighting
const hemisphereLight = new THREE.HemisphereLight(0x87ceeb, 0x4a4a4a, 1.5);
scene.add(hemisphereLight);

const directionalLight = new THREE.DirectionalLight(0xffffff, 2.5); // Increased intensity
directionalLight.position.set(-30, 50, 0);
directionalLight.castShadow = true;
directionalLight.shadow.mapSize.width = 4096; // Higher resolution shadows
directionalLight.shadow.mapSize.height = 4096;
directionalLight.shadow.camera.left = -50;
directionalLight.shadow.camera.right = 50;
directionalLight.shadow.camera.top = 50;
directionalLight.shadow.camera.bottom = -50;
directionalLight.shadow.bias = -0.0001; // Mitigate shadow acne
scene.add(directionalLight);

// Add a subtle light to the gun itself so it's not completely dark in shadows
const gunLight = new THREE.PointLight(0xffffff, 0.2);
gunLight.position.set(0, 0, 0); // Relative to the pistol group
pistolGroup.add(gunLight);

// Ground
const groundGeometry = new THREE.PlaneGeometry(200, 200);
const groundMaterial = new THREE.MeshStandardMaterial({ 
    map: groundTexture, 
    metalness: 0.1, 
    roughness: 0.8 
});
const ground = new THREE.Mesh(groundGeometry, groundMaterial);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const grid = new THREE.GridHelper(200, 200, 0xffffff, 0xffffff);
grid.material.opacity = 0.1;
grid.material.transparent = true;
scene.add(grid);

// Target Texture
const targetTexture = textureLoader.load('target.png');

// Debris creation
function createDebris(position, color, count = 5) {
    for (let i = 0; i < count; i++) {
        const size = Math.random() * 0.2 + 0.1;
        const pieceGeometry = new THREE.BoxGeometry(size, size, size);
        const pieceMaterial = new THREE.MeshStandardMaterial({ color: color });
        const pieceMesh = new THREE.Mesh(pieceGeometry, pieceMaterial);
        pieceMesh.position.copy(position);

        const velocity = new THREE.Vector3(
            (Math.random() - 0.5) * 5,
            Math.random() * 5 + 2,
            (Math.random() - 0.5) * 5
        );

        debris.push({
            mesh: pieceMesh,
            velocity: velocity,
            lifetime: Math.random() * 1.5 + 0.5 // 0.5 to 2 seconds lifetime
        });
        scene.add(pieceMesh);
    }
}

// Parkour Platform Creation
function createParkourPlatform(size, position, color = 0x3333ff) {
    const platformGeometry = new THREE.BoxGeometry(size.x, size.y, size.z);
    // A slightly shiny, blue material for platforms
    const platformMaterial = new THREE.MeshStandardMaterial({ map: wallTexture, color: color, metalness: 0.4, roughness: 0.6 });
    const platform = new THREE.Mesh(platformGeometry, platformMaterial);
    platform.position.copy(position);
    platform.castShadow = true;
    platform.receiveShadow = true;
    scene.add(platform);

    // Add to colliders for physics
    const platformBBox = new THREE.Box3().setFromObject(platform);
    platform.userData.bbox = platformBBox;
    colliders.push(platform);

    return platform;
}

// Map Objects
function createWall(size, position, rotationY = 0) {
    const wallGeometry = new THREE.BoxGeometry(size.x, size.y, size.z);
    const wallMaterial = new THREE.MeshStandardMaterial({ map: wallTexture, metalness: 0.2, roughness: 0.7 });
    const wall = new THREE.Mesh(wallGeometry, wallMaterial);
    wall.position.copy(position);
    wall.rotation.y = rotationY;
    wall.castShadow = true;
    wall.receiveShadow = true;
    scene.add(wall);
    
    // Add to colliders for physics
    const wallBBox = new THREE.Box3().setFromObject(wall);
    wall.userData.bbox = wallBBox;
    colliders.push(wall);
    
    return wall;
}

// Refactored Target Creation
function createTargetMesh() {
    const targetGroup = new THREE.Group();

    // Stand
    const standGeometry = new THREE.BoxGeometry(0.1, 1, 0.1);
    const standMaterial = new THREE.MeshStandardMaterial({ color: 0x654321 });
    const stand = new THREE.Mesh(standGeometry, standMaterial);
    stand.position.y = 0.5;
    stand.castShadow = true;
    targetGroup.add(stand);

    // Target Face
    const targetSize = 0.5;
    const targetGeometry = new THREE.CylinderGeometry(targetSize, targetSize, 0.1, 32);
    const targetMaterial = new THREE.MeshStandardMaterial({ map: targetTexture });
    const targetFace = new THREE.Mesh(targetGeometry, targetMaterial);
    
    // Position target on top of stand
    targetFace.position.y = 1 + targetSize;
    targetFace.rotation.x = Math.PI / 2; // Face forward
    
    targetFace.castShadow = true;
    
    // Add custom data for hit detection
    targetFace.userData.isTarget = true;
    targetFace.userData.parentGroup = targetGroup;
    targetGroup.userData.isHit = false;
    targetGroup.userData.hitTime = 0; // Time when it was hit
    targetGroup.userData.targetMesh = targetFace; // Reference to the shootable part
    targetGroup.userData.type = 'paper'; // For animation handling

    targetGroup.add(targetFace);
    
    // Add the interactive part to breakableBlocks
    breakableBlocks.push(targetFace);
    // Add the whole group for animation
    targets.push(targetGroup);

    return targetGroup;
}

function createSteelPlateTarget(position) {
    const targetGroup = new THREE.Group();
    targetGroup.position.copy(position);

    // Stand
    const standGeometry = new THREE.BoxGeometry(0.1, 1, 0.1);
    const standMaterial = new THREE.MeshStandardMaterial({ color: 0x654321 });
    const stand = new THREE.Mesh(standGeometry, standMaterial);
    stand.position.y = 0.5;
    stand.castShadow = true;
    targetGroup.add(stand);

    // Hinge for swinging
    const hinge = new THREE.Group();
    hinge.position.y = 1.35; // Position at top of stand
    targetGroup.add(hinge);

    // Plate
    const plateGeometry = new THREE.BoxGeometry(0.6, 0.8, 0.05);
    const plateMaterial = new THREE.MeshStandardMaterial({ color: 0x606060, metalness: 0.8, roughness: 0.3 });
    const plate = new THREE.Mesh(plateGeometry, plateMaterial);
    plate.position.y = -0.4; // Hangs from the hinge
    plate.castShadow = true;
    hinge.add(plate);

    // User Data for interaction
    plate.userData.isTarget = true;
    plate.userData.parentGroup = targetGroup;
    targetGroup.userData.isHit = false;
    targetGroup.userData.hitTime = 0;
    targetGroup.userData.targetMesh = plate;
    targetGroup.userData.type = 'steel'; // For animation handling
    targetGroup.userData.hinge = hinge; // Reference to the swinging part

    scene.add(targetGroup);
    breakableBlocks.push(plate);
    targets.push(targetGroup);

    return targetGroup;
}

function createTrainingDummy(position) {
    if (!trainingDummyModel) return;

    const dummyGroup = new THREE.Group();
    dummyGroup.position.copy(position);
    
    const dummyModelClone = trainingDummyModel.clone();
    dummyModelClone.scale.set(1.2, 1.2, 1.2);
    dummyModelClone.position.y = 1;

    // Store all mesh parts to re-enable them later
    const meshes = [];
    dummyModelClone.traverse(child => {
        if (child.isMesh) {
            child.userData.isTarget = true;
            child.userData.type = 'dummy';
            child.userData.parentGroup = dummyGroup;
            breakableBlocks.push(child);
            meshes.push(child);
        }
    });

    dummyGroup.add(dummyModelClone);

    // User data for the group
    dummyGroup.userData = {
        isHit: false,
        hitTime: 0,
        type: 'dummy',
        initialRotation: dummyModelClone.rotation.clone(),
        meshes: meshes, // Store meshes for re-enabling
        model: dummyModelClone // Direct reference to the shaking part
    };

    targets.push(dummyGroup);
    scene.add(dummyGroup);
    addColliderForObject(dummyGroup);
}

function createTarget(position) {
    const targetGroup = createTargetMesh();
    targetGroup.position.copy(position);
    scene.add(targetGroup);
}

function createMovingTarget(position, width = 10, speed = 3) {
    const movingTargetSystem = new THREE.Group();
    movingTargetSystem.position.copy(position);
    
    // Rails
    const railGeometry = new THREE.BoxGeometry(width, 0.1, 0.1);
    const railMaterial = new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.8, roughness: 0.4 });
    
    const rail1 = new THREE.Mesh(railGeometry, railMaterial);
    rail1.position.z = 0.15;
    movingTargetSystem.add(rail1);
    
    const rail2 = new THREE.Mesh(railGeometry, railMaterial);
    rail2.position.z = -0.15;
    movingTargetSystem.add(rail2);

    // Target Cart (this is what moves)
    const cart = new THREE.Group();
    movingTargetSystem.add(cart);

    // Attach target to cart
    const targetMesh = createTargetMesh();
    targetMesh.position.y = 0.1; // Place it slightly above the rails
    cart.add(targetMesh);
    
    // Configure movement data
    movingTargetSystem.userData = {
        isMovingTarget: true,
        cart: cart,
        startX: -width / 2,
        endX: width / 2,
        speed: speed,
        direction: 1 // 1 for right, -1 for left
    };

    movingTargets.push(movingTargetSystem);
    scene.add(movingTargetSystem);
}

function addColliderForObject(object, scale = {x: 1, y: 1, z: 1}) {
    // Wait for the object to have geometry and be positioned
    setTimeout(() => {
        if (!object.parent) return; // Don't add if not in scene
        object.updateWorldMatrix(true, false);
        const bbox = new THREE.Box3().setFromObject(object);

        // Adjust bbox size if needed (e.g., for thin objects)
        const size = new THREE.Vector3();
        bbox.getSize(size);
        const center = new THREE.Vector3();
        bbox.getCenter(center);

        // Make hitboxes slightly larger for better collision feel
        size.x = Math.max(size.x, 0.5); 
        size.z = Math.max(size.z, 0.5);

        const adjustedBbox = new THREE.Box3();
        adjustedBbox.setFromCenterAndSize(center, size);

        object.userData.bbox = adjustedBbox;
        colliders.push(object);
    }, 100); // Delay to ensure model is loaded and positioned
}

function createBarrels(position, arrangement = 'stack') {
    if (!barrelModel) return;

    const barrelGroup = new THREE.Group();
    barrelGroup.position.copy(position);

    if (arrangement === 'stack') {
        const positions = [
            { x: 0, y: 0.5, z: 0 },
            { x: 0.7, y: 0.5, z: 0 },
            { x: 0.35, y: 1.5, z: 0 },
        ];
        positions.forEach(pos => {
            const barrel = barrelModel.clone();
            barrel.scale.set(0.5, 0.5, 0.5);
            barrel.position.set(pos.x, pos.y, pos.z);
            barrel.traverse(child => {
                if (child.isMesh) {
                    child.userData.isDestructible = true;
                    child.userData.type = 'barrel';
                    breakableBlocks.push(child);
                }
            });
            barrelGroup.add(barrel);
        });
    } else { // 'line'
        const barrel = barrelModel.clone();
        barrel.scale.set(0.5, 0.5, 0.5);
        barrel.position.set(0, 0.5, 0);
        barrel.traverse(child => {
            if (child.isMesh) {
                child.userData.isDestructible = true;
                child.userData.type = 'barrel';
                breakableBlocks.push(child);
            }
        });
        barrelGroup.add(barrel);
    }
    scene.add(barrelGroup);
    addColliderForObject(barrelGroup);
}

function createBarricade(position, rotationY = 0) {
    if (!barricadeModel) return;

    const barricade = barricadeModel.clone();
    barricade.position.copy(position);
    barricade.rotation.y = rotationY;
    barricade.scale.set(1.5, 1.5, 1.5);
    scene.add(barricade);
    addColliderForObject(barricade);
}

function createControlsBoard() {
    const canvas = document.createElement('canvas');
    const width = 1024;
    const height = 512;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');

    // Background
    context.fillStyle = '#6F4E37'; // Coffee brown for a wooden look
    context.fillRect(0, 0, width, height);

    // Border
    context.strokeStyle = '#3D2B1F'; // Darker wood color for border
    context.lineWidth = 20;
    context.strokeRect(0, 0, width, height);

    // Text style
    context.fillStyle = 'white';
    context.font = 'bold 52px "Courier New", Courier, monospace';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.shadowColor = 'rgba(0,0,0,0.5)';
    context.shadowOffsetX = 3;
    context.shadowOffsetY = 3;

    // Title
    context.fillText('CONTROLS', width / 2, 70);

    // Controls text
    context.font = '38px "Courier New", Courier, monospace';
    context.textAlign = 'left';
    context.shadowOffsetX = 2;
    context.shadowOffsetY = 2;

    const controlsText = [
        'Move       - W, A, S, D',
        'Run        - SHIFT',
        'Jump       - SPACE',
        'Look       - MOUSE',
        'Shoot      - LEFT CLICK',
        'Aim        - RIGHT CLICK',
        'Reload     - R'
    ];

    controlsText.forEach((text, index) => {
        context.fillText(text, 80, 150 + index * 45);
    });

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;

    // Board Mesh
    const boardGeometry = new THREE.BoxGeometry(4, 2, 0.2);
    const boardMaterial = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.8, metalness: 0.1 });
    const board = new THREE.Mesh(boardGeometry, boardMaterial);
    board.castShadow = true;
    board.receiveShadow = true;
    
    // Posts
    const postGeometry = new THREE.BoxGeometry(0.15, 1.5, 0.15);
    const postMaterial = new THREE.MeshStandardMaterial({ color: '#3D2B1F' });
    
    const post1 = new THREE.Mesh(postGeometry, postMaterial);
    post1.position.set(-1.8, -0.25, -0.1); // Relative to board
    post1.castShadow = true;
    board.add(post1);

    const post2 = new THREE.Mesh(postGeometry, postMaterial);
    post2.position.set(1.8, -0.25, -0.1); // Relative to board
    post2.castShadow = true;
    board.add(post2);

    // Position and rotate the whole sign
    board.position.set(0, 1.5, -5);
    board.rotation.y = 0;
    
    scene.add(board);
    addColliderForObject(board);
}

function createParkourCourse() {
    const startX = 45;
    const startZ = 40;

    // 1. Starting platform
    createParkourPlatform(new THREE.Vector3(4, 1, 4), new THREE.Vector3(startX, 0.5, startZ));

    // 2. First jump
    createParkourPlatform(new THREE.Vector3(3, 1, 3), new THREE.Vector3(startX, 2.5, startZ - 6));

    // 3. Series of smaller hops, going up
    createParkourPlatform(new THREE.Vector3(2, 1, 2), new THREE.Vector3(startX - 5, 5, startZ - 10));
    createParkourPlatform(new THREE.Vector3(2, 1, 2), new THREE.Vector3(startX - 5, 7.5, startZ - 16));
    
    // 4. Long jump across
    createParkourPlatform(new THREE.Vector3(6, 1, 3), new THREE.Vector3(startX - 15, 9, startZ - 16));

    // 5. Zig-zag platforms
    createParkourPlatform(new THREE.Vector3(2.5, 1, 2.5), new THREE.Vector3(startX - 22, 11, startZ - 12));
    createParkourPlatform(new THREE.Vector3(2.5, 1, 2.5), new THREE.Vector3(startX - 22, 13, startZ - 20));

    // 6. Another long jump to a higher platform
    createParkourPlatform(new THREE.Vector3(4, 1.5, 4), new THREE.Vector3(startX - 35, 15, startZ - 20));
    
    // 7. A challenging jump requiring double jump
    createParkourPlatform(new THREE.Vector3(2, 1.5, 2), new THREE.Vector3(startX - 35, 22, startZ - 28));

    // 8. Final platform
    const finalPlatform = createParkourPlatform(new THREE.Vector3(10, 2, 10), new THREE.Vector3(startX - 20, 25, startZ - 35), 0xffd700); // Gold color

    // Add a steel target on the final platform as a reward
    createSteelPlateTarget(new THREE.Vector3(startX - 20, 27, startZ - 35));
}

function createShootingRange() {
    // Boundary walls - made taller
    createWall(new THREE.Vector3(100, 50, 2), new THREE.Vector3(0, 25, -50)); // Back wall
    createWall(new THREE.Vector3(100, 50, 2), new THREE.Vector3(0, 25, 50)); // Front wall (behind player)
    createWall(new THREE.Vector3(2, 50, 100), new THREE.Vector3(-50, 25, 0)); // Left wall
    createWall(new THREE.Vector3(2, 50, 100), new THREE.Vector3(50, 25, 0)); // Right wall

    // Some obstacles
    createWall(new THREE.Vector3(10, 3, 2), new THREE.Vector3(-15, 1.5, -15));
    createWall(new THREE.Vector3(10, 3, 2), new THREE.Vector3(15, 1.5, -25));
    createWall(new THREE.Vector3(2, 3, 10), new THREE.Vector3(25, 1.5, -10));

    // Raised platform
    createWall(new THREE.Vector3(15, 0.5, 10), new THREE.Vector3(-35, 0.25, -10));

    // Add new objects
    setTimeout(() => {
        // Barrels
        createBarrels(new THREE.Vector3(20, 0, -15));
        createBarrels(new THREE.Vector3(-20, 0, -20), 'line');

        // Barricades
        createBarricade(new THREE.Vector3(0, 0, 5), Math.PI / 8);
        createBarricade(new THREE.Vector3(-10, 0, -5), -Math.PI / 6);
        createBarricade(new THREE.Vector3(30, 0, -20), Math.PI / 2);

        // Dummies
        createTrainingDummy(new THREE.Vector3(5, 0, -5)); // Dummy near spawn
        createTrainingDummy(new THREE.Vector3(10, 0, 0));
        createTrainingDummy(new THREE.Vector3(-15, 0, 10));
        createTrainingDummy(new THREE.Vector3(30, 0, -30));
        createTrainingDummy(new THREE.Vector3(-38, 0.75, -10)); // On platform
    }, 500); // Delay to ensure models are loaded

    // Place targets
    // Back row
    createTarget(new THREE.Vector3(0, 0, -40));
    createTarget(new THREE.Vector3(-10, 0, -42));
    createTarget(new THREE.Vector3(10, 0, -42));
    // Mid-range
    createTarget(new THREE.Vector3(-25, 0, -30));
    createTarget(new THREE.Vector3(25, 0, -30));
    // Side targets
    createSteelPlateTarget(new THREE.Vector3(40, 0, -15));
    createTarget(new THREE.Vector3(-40, 0, -25));
    // On top of obstacles
    createSteelPlateTarget(new THREE.Vector3(15, 3, -25));
    createTarget(new THREE.Vector3(-15, 3, -15));
    createSteelPlateTarget(new THREE.Vector3(-35, 0.75, -12)); // On platform
    createTarget(new THREE.Vector3(-32, 0.75, -8)); // On platform

    // Moving targets at the back
    createMovingTarget(new THREE.Vector3(0, 0.1, -48), 30, 4); // Center, wide, medium speed
    createMovingTarget(new THREE.Vector3(25, 0.1, -46), 20, 6); // Right, narrower, faster
    createMovingTarget(new THREE.Vector3(-25, 0.1, -46), 20, 6); // Left, narrower, faster

    createControlsBoard();
    createParkourCourse();
}

createShootingRange();

// Player setup
const playerHeight = 1.8;
const slideHeight = 0.9;
camera.position.y = playerHeight;

// Controls
const controls = new PointerLockControls(camera, document.body);
const blocker = document.getElementById('blocker');
const instructions = document.getElementById('instructions');
const crosshair = document.getElementById('crosshair');

instructions.addEventListener('click', () => {
    controls.lock();
});

controls.addEventListener('lock', () => {
    instructions.style.display = 'none';
    blocker.style.display = 'none';
    crosshair.style.display = 'block';
    ammoDisplay.style.display = 'block';
    updateAmmoDisplay();
});

controls.addEventListener('unlock', () => {
    // Don't show main instructions if badge menu is open
    if (!isBadgeMenuOpen) {
        blocker.style.display = 'block';
        instructions.style.display = '';
    }
    crosshair.style.display = 'none';
    ammoDisplay.style.display = 'none';
});

scene.add(controls.getObject());

// Movement variables
const moveSpeed = 6.0; // Player walking speed
const runningSpeed = 10.0; // Player running speed
const jumpHeight = 8.0;
const gravity = -20.0;
const playerVelocity = new THREE.Vector3();
const playerDirection = new THREE.Vector3();
let moveForward = false;
let moveBackward = false;
let moveLeft = false;
let moveRight = false;
let canJump = false;
let canDoubleJump = false;
let isRunning = false;

function startSlide() {
    // Can only slide if moving forward, on the ground, and not already sliding
    if (moveForward && canJump && !isSliding) {
        isSliding = true;
        slideTimer = slideDuration;
        isAiming = false; // Cancel aiming when sliding
        // Give a forward impulse
        const forwardDirection = new THREE.Vector3();
        camera.getWorldDirection(forwardDirection);
        playerVelocity.x += forwardDirection.x * 5;
        playerVelocity.z += forwardDirection.z * 5;
    }
}

// Keyboard controls
const onKeyDown = (event) => {
    switch (event.code) {
        case 'ArrowUp':
        case 'KeyW':
            moveForward = true;
            break;
        case 'ArrowLeft':
        case 'KeyA':
            moveLeft = true;
            break;
        case 'ArrowDown':
        case 'KeyS':
            moveBackward = true;
            break;
        case 'ArrowRight':
        case 'KeyD':
            moveRight = true;
            break;
        case 'Space':
            if (canJump) {
                playerVelocity.y = jumpHeight;
                canJump = false;
            } else if (canDoubleJump) {
                playerVelocity.y = jumpHeight;
                canDoubleJump = false;
            }
            break;
        case 'KeyR':
            if (ammo < maxAmmo) {
                startReload();
            }
            break;
        case 'ShiftLeft':
        case 'ShiftRight':
            isRunning = true;
            break;
        case 'ControlLeft':
        case 'ControlRight':
            startSlide();
            break;
        case 'KeyQ':
            if (controls.isLocked) {
                openBadgeMenu();
            } else if (isBadgeMenuOpen) {
                closeBadgeMenu();
            }
            break;
    }
};

const onKeyUp = (event) => {
    switch (event.code) {
        case 'ArrowUp':
        case 'KeyW':
            moveForward = false;
            break;
        case 'ArrowLeft':
        case 'KeyA':
            moveLeft = false;
            break;
        case 'ArrowDown':
        case 'KeyS':
            moveBackward = false;
            break;
        case 'ArrowRight':
        case 'KeyD':
            moveRight = false;
            break;
        case 'ShiftLeft':
        case 'ShiftRight':
            isRunning = false;
            break;
    }
};

document.addEventListener('keydown', onKeyDown);
document.addEventListener('keyup', onKeyUp);

function startReload() {
    if (isReloading || !reloadAction || ammo === maxAmmo) return;

    isReloading = true;
    playSound(reloadBuffer);
    reloadAction.stop().play();
    updateAmmoDisplay();
}

function knockDownTarget(targetMesh) {
    const targetGroup = targetMesh.userData.parentGroup;
    if (targetGroup && !targetGroup.userData.isHit) {
        targetGroup.userData.isHit = true;
        targetGroup.userData.hitTime = clock.getElapsedTime();

        if (targetGroup.userData.type === 'steel') {
            playSound(metalHitBuffer);
        } else if (targetGroup.userData.type === 'dummy') {
            playSound(metalHitBuffer); // Re-use metal sound for a solid 'thwack'
        }

        // Make it non-shootable temporarily
        const meshesToDisable = targetGroup.userData.meshes || [targetMesh];
        meshesToDisable.forEach(mesh => {
            const index = breakableBlocks.indexOf(mesh);
            if (index > -1) {
                breakableBlocks.splice(index, 1);
            }
        });
        
        return true; // Hit was successful
    }
    return false; // Target was already hit or invalid
}

function destroyObject(object) {
    if (object.userData.type === 'barrel') {
        const index = breakableBlocks.indexOf(object);
        if (index > -1) {
            breakableBlocks.splice(index, 1);
        }
        
        // Use a world position for the debris
        const worldPosition = new THREE.Vector3();
        object.getWorldPosition(worldPosition);

        createDebris(worldPosition, 0x8B0000, 7); // Dark red debris for barrel
        playSound(barrelDestroyBuffer);
        
        object.visible = false; // Hide it
        
        // Remove it from scene after a delay to prevent pop-in issues with sound/effects
        setTimeout(() => {
            if (object.parent) {
                object.parent.remove(object);
            }
        }, 1000);

        return true;
    }
    return false;
}

// Shooting
const raycaster = new THREE.Raycaster();
document.addEventListener('mousedown', (event) => {
    if (controls.isLocked) {
        if (event.button === 0) { // Left mouse button
            if (isReloading || (shootAction && shootAction.isRunning())) {
                return;
            }

            if (ammo > 0) {
                if (shootAction) {
                    shootAction.stop().play();
                    playSound(gunshotBuffer);
                    ammo--;
                    updateAmmoDisplay();
                    gameStats.shotsFired++;

                    // Raycast for hits
                    raycaster.setFromCamera({ x: 0, y: 0 }, camera);
                    const intersects = raycaster.intersectObjects(breakableBlocks);

                    let successfulHit = false;
                    if (intersects.length > 0) {
                        const intersectedObject = intersects[0].object;
                        if (intersectedObject.userData.isTarget) {
                            if (knockDownTarget(intersectedObject)) {
                                successfulHit = true;
                                gameStats.totalHits++;
                                if (intersectedObject.userData.type === 'dummy') {
                                    if (!gameStats.dummyHits) gameStats.dummyHits = 0;
                                    gameStats.dummyHits++;
                                }
                            }
                        } else if (intersectedObject.userData.isDestructible) {
                            if (destroyObject(intersectedObject)) {
                                successfulHit = true;
                                gameStats.totalHits++;
                            }
                        }
                    }

                    if (successfulHit) {
                        gameStats.consecutiveHits++;
                    } else {
                        // Reset combo on miss. A shot that hits an already-down target is a miss in terms of combo.
                        gameStats.consecutiveHits = 0;
                    }
                    
                    checkAllBadges();
                }
            } else {
                // Out of ammo, trigger reload
                startReload();
            }
        } else if (event.button === 2) { // Right mouse button
            isAiming = true;
        }
    }
});

document.addEventListener('mouseup', (event) => {
    if (controls.isLocked && event.button === 2) { // Right mouse button
        isAiming = false;
    }
});

// Prevent context menu on right-click
document.addEventListener('contextmenu', (event) => event.preventDefault());

// Handle window resize
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
    ssaoPass.setSize(window.innerWidth, window.innerHeight);
});

const clock = new THREE.Clock();

function animate() {
    requestAnimationFrame(animate);

    const delta = clock.getDelta();
    const elapsedTime = clock.getElapsedTime();

    // Determine player movement state for bobbing
    const isMovingOnGround = (moveForward || moveBackward || moveLeft || moveRight) && canJump;

    if (mixer) {
        mixer.update(delta);
    }

    // Handle sliding state
    if (isSliding) {
        slideTimer -= delta;
        if (slideTimer <= 0) {
            isSliding = false;
        }
    }

    // Aiming and sliding transition - check if positions are initialized
    if (pistolGroup && defaultPistolPosition && aimPistolPosition && slidePistolPosition) {
        let baseTargetPosition;
        let targetFov = defaultFov;
        
        if (isSliding) {
            baseTargetPosition = slidePistolPosition;
        } else if (isAiming) {
            baseTargetPosition = aimPistolPosition;
            targetFov = aimFov;
        } else {
            baseTargetPosition = defaultPistolPosition;
        }

        // --- Weapon Bobbing ---
        let currentBob = { frequency: 0, amplitude: 0 };

        if (isSliding) {
            // No bob while sliding, it's a fixed different position
        } else if (isAiming) {
            currentBob = idleBob;
        } else if (isMovingOnGround) {
            currentBob = isRunning ? runBob : walkBob;
        } else {
            currentBob = idleBob;
        }

        const finalTargetPosition = baseTargetPosition.clone();
        if (currentBob.amplitude > 0) {
            const bobX = Math.cos(elapsedTime * currentBob.frequency) * currentBob.amplitude * 0.3; // Less side-to-side
            const bobY = Math.sin(elapsedTime * currentBob.frequency) * currentBob.amplitude; // Smoother up-down
            finalTargetPosition.x += bobX;
            finalTargetPosition.y += bobY;
        }

        pistolGroup.position.lerp(finalTargetPosition, 15 * delta);
        camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 15 * delta);
        camera.updateProjectionMatrix();
    }

    // Update moving targets
    movingTargets.forEach(system => {
        const { cart, startX, endX, speed, direction } = system.userData;
        
        cart.position.x += speed * direction * delta;

        if (cart.position.x >= endX) {
            cart.position.x = endX;
            system.userData.direction = -1;
        } else if (cart.position.x <= startX) {
            cart.position.x = startX;
            system.userData.direction = 1;
        }
    });

    // Update targets
    targets.forEach(target => {
        const userData = target.userData;
        // If target is hit, animate it.
        if (userData.isHit) {
            if (userData.type === 'paper') {
                const fallRotation = -Math.PI / 2;
                if (target.rotation.x > fallRotation + 0.01) {
                     target.rotation.x = THREE.MathUtils.lerp(target.rotation.x, fallRotation, 8 * delta);
                } else {
                     target.rotation.x = fallRotation;
                }
            } else if (userData.type === 'steel') {
                const swingRotation = -Math.PI / 2.5;
                if (userData.hinge.rotation.x > swingRotation + 0.01) {
                    userData.hinge.rotation.x = THREE.MathUtils.lerp(userData.hinge.rotation.x, swingRotation, 15 * delta);
                } else {
                    userData.hinge.rotation.x = swingRotation;
                }
            } else if (userData.type === 'dummy') {
                const hitDuration = 0.4; // How long the shake effect lasts
                const timeSinceHit = elapsedTime - userData.hitTime;
                
                if (timeSinceHit < hitDuration) {
                    // Shake effect
                    const shakeAmount = 0.1 * (1 - (timeSinceHit / hitDuration)); // Decrease shake over time
                    const dummyObject = userData.model;
                    dummyObject.rotation.z = userData.initialRotation.z + (Math.random() - 0.5) * shakeAmount;
                    dummyObject.rotation.x = userData.initialRotation.x + (Math.random() - 0.5) * shakeAmount;
                }
            }

            // After a delay, reset the target. Steel plates reset faster.
            const resetTime = userData.type === 'steel' ? 1.5 : (userData.type === 'dummy' ? 0.5 : 2.5);
            if (elapsedTime - userData.hitTime > resetTime) {
                userData.isHit = false;
                // Add it back to the shootable objects list if not already there
                const meshesToEnable = userData.meshes || [userData.targetMesh];
                meshesToEnable.forEach(mesh => {
                    if (mesh && !breakableBlocks.includes(mesh)) {
                        breakableBlocks.push(mesh);
                    }
                });
            }
        } else { // If not hit, animate it standing up.
             if (userData.type === 'paper') {
                const standRotation = 0;
                if (target.rotation.x < standRotation - 0.01) {
                     target.rotation.x = THREE.MathUtils.lerp(target.rotation.x, standRotation, 4 * delta);
                } else {
                     target.rotation.x = standRotation;
                }
             } else if (userData.type === 'steel') {
                const standRotation = 0;
                if (userData.hinge.rotation.x < standRotation - 0.01) {
                    userData.hinge.rotation.x = THREE.MathUtils.lerp(userData.hinge.rotation.x, standRotation, 5 * delta);
                } else {
                    userData.hinge.rotation.x = standRotation;
                }
             } else if (userData.type === 'dummy') {
                const dummyObject = userData.model;
                if (dummyObject) {
                    dummyObject.rotation.lerp(userData.initialRotation, 10 * delta);
                }
             }
        }
    });

    // Update debris
    for (let i = debris.length - 1; i >= 0; i--) {
        const piece = debris[i];
        piece.velocity.y += gravity * delta;
        piece.mesh.position.add(piece.velocity.clone().multiplyScalar(delta));
        piece.lifetime -= delta;

        if (piece.lifetime <= 0) {
            scene.remove(piece.mesh);
            debris.splice(i, 1);
        }
    }

    if (controls.isLocked) {
        const player = controls.getObject();
        const currentHeight = isSliding ? slideHeight : playerHeight;
        const playerHalfHeight = currentHeight / 2;

        // --- Calculate movement direction ---
        playerDirection.z = Number(moveBackward) - Number(moveForward); // Corrected forward/backward
        playerDirection.x = Number(moveRight) - Number(moveLeft);
        playerDirection.normalize();

        // --- Speed and state adjustments ---
        let currentSpeed = moveSpeed;
        if (isSliding) {
            currentSpeed *= slideSpeedBoost;
            playerDirection.x = 0; // No side-to-side control while sliding
            if (playerDirection.z > 0) playerDirection.z = 0; // No moving backward while sliding, use > because forward is negative z
        } else if (isRunning) {
            currentSpeed = runningSpeed;
        }

        // --- Update Velocity ---
        const moveWorldDirection = new THREE.Vector3(playerDirection.x, 0, playerDirection.z);
        moveWorldDirection.applyQuaternion(player.quaternion);
        
        playerVelocity.x = moveWorldDirection.x * currentSpeed;
        playerVelocity.z = moveWorldDirection.z * currentSpeed;

        // Apply gravity
        playerVelocity.y += gravity * delta;

        // --- Collision Detection and Resolution ---
        const playerCollider = new THREE.Box3();
        const playerSize = new THREE.Vector3(0.5, currentHeight, 0.5);

        // Calculate total movement for this frame
        let moveDelta = playerVelocity.clone().multiplyScalar(delta);

        // --- Separate Axis Collision ---
        
        // 1. Move on X axis and check for collisions
        let tempPlayerPosition = player.position.clone().add(new THREE.Vector3(moveDelta.x, 0, 0));
        playerCollider.setFromCenterAndSize(tempPlayerPosition, playerSize);
        for (const collider of colliders) {
            if (collider.userData.bbox && playerCollider.intersectsBox(collider.userData.bbox)) {
                moveDelta.x = 0;
                playerVelocity.x = 0;
                break;
            }
        }
        player.position.x += moveDelta.x;

        // 2. Move on Z axis and check for collisions
        tempPlayerPosition = player.position.clone().add(new THREE.Vector3(0, 0, moveDelta.z));
        playerCollider.setFromCenterAndSize(tempPlayerPosition, playerSize);
        for (const collider of colliders) {
            if (collider.userData.bbox && playerCollider.intersectsBox(collider.userData.bbox)) {
                moveDelta.z = 0;
                playerVelocity.z = 0;
                break;
            }
        }
        player.position.z += moveDelta.z;

        // 3. Move on Y axis and check for collisions
        let onGround = false;
        tempPlayerPosition = player.position.clone().add(new THREE.Vector3(0, moveDelta.y, 0));
        playerCollider.setFromCenterAndSize(tempPlayerPosition, playerSize);
        
        // Check for ground collision (falling)
        if (playerVelocity.y <= 0) {
            for (const collider of colliders) {
                const wallBBox = collider.userData.bbox;
                if (wallBBox && playerCollider.intersectsBox(wallBBox)) {
                     // Check if player was previously above the box
                    if (player.position.y - playerHalfHeight >= wallBBox.max.y - 0.01) {
                        player.position.y = wallBBox.max.y + playerHalfHeight;
                        playerVelocity.y = 0;
                        moveDelta.y = 0;
                        onGround = true;
                        break;
                    }
                }
            }
        } else { // Check for head collision (jumping)
             for (const collider of colliders) {
                const wallBBox = collider.userData.bbox;
                if (wallBBox && playerCollider.intersectsBox(wallBBox)) {
                    if (player.position.y + playerHalfHeight <= wallBBox.min.y + 0.01) {
                         player.position.y = wallBBox.min.y - playerHalfHeight;
                         playerVelocity.y = 0;
                         moveDelta.y = 0;
                         break;
                    }
                }
            }
        }

        // Apply final vertical movement if not already adjusted by collision
        if (!onGround) {
            player.position.y += moveDelta.y;
        }

        // --- Ground Check (includes floor and objects) ---
        if (onGround) {
            canJump = true;
            canDoubleJump = true;
        } else {
            // Check against main ground plane
            if (player.position.y <= currentHeight) {
                playerVelocity.y = 0;
                player.position.y = currentHeight;
                canJump = true;
                canDoubleJump = true;
            } else {
                // If not on an object and not on the floor, player is airborne.
                canJump = false;
            }
        }
    }

    renderer.render(scene, camera);
    composer.render();
}

animate();