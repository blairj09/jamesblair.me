// Three.js preview for the hex sticker holder: orbit view, assembly animation,
// and on-lid artwork move/scale/rotate handles.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { applyHolderArrangement, buildHolderModel, disposeHolderModel, LID_PLUG_HEIGHT, LOGO_POSITION_LIMIT, } from './holder-model.js';
function capturePose(object) {
    return {
        position: object.position.clone(),
        quaternion: object.quaternion.clone(),
    };
}
function segmentProgress(value, start, end) {
    const progress = THREE.MathUtils.clamp((value - start) / (end - start), 0, 1);
    return progress * progress * (3 - 2 * progress);
}
function applyAssemblyProgress(body, lid, printBody, assembledBody, printLid, assembledLid, rotationY, hoverY, progress) {
    // Lift clear, rotate at the side, align, lower to a visible hover, then insert.
    const bodyProgress = segmentProgress(progress, 0.18, 0.62);
    const liftProgress = segmentProgress(progress, 0, 0.18);
    const rotationProgress = segmentProgress(progress, 0.18, 0.42);
    const alignmentProgress = segmentProgress(progress, 0.42, 0.6);
    const approachProgress = segmentProgress(progress, 0.6, 0.72);
    const insertionProgress = segmentProgress(progress, 0.78, 1);
    body.position.lerpVectors(printBody.position, assembledBody.position, bodyProgress);
    body.quaternion.copy(printBody.quaternion).slerp(assembledBody.quaternion, bodyProgress);
    lid.position.x = THREE.MathUtils.lerp(printLid.position.x, assembledLid.position.x, alignmentProgress);
    lid.position.z = THREE.MathUtils.lerp(printLid.position.z, assembledLid.position.z, alignmentProgress);
    lid.position.y = progress < 0.6
        ? THREE.MathUtils.lerp(printLid.position.y, rotationY, liftProgress)
        : progress < 0.78
            ? THREE.MathUtils.lerp(rotationY, hoverY, approachProgress)
            : THREE.MathUtils.lerp(hoverY, assembledLid.position.y, insertionProgress);
    lid.quaternion.copy(printLid.quaternion).slerp(assembledLid.quaternion, rotationProgress);
}
function fitCamera(container, model, camera, controls, keepDirection) {
    const box = new THREE.Box3().setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const viewport = container.getBoundingClientRect();
    const aspect = viewport.width && viewport.height ? viewport.width / viewport.height : 1;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    const halfVerticalFov = THREE.MathUtils.degToRad(camera.fov / 2);
    const verticalFit = size.y / (2 * Math.tan(halfVerticalFov));
    const horizontalFit = Math.max(size.x, size.z) / (2 * Math.tan(halfVerticalFov) * aspect);
    const distance = Math.max(78, Math.max(verticalFit, horizontalFit) * 1.22 + Math.min(size.x, size.z) * 0.3);
    const direction = keepDirection
        ? camera.position.clone().sub(controls.target).normalize()
        : new THREE.Vector3(1, 0.62, 1).normalize();
    controls.target.copy(center);
    camera.position.copy(center).add(direction.multiplyScalar(distance));
    controls.update();
}
function normalizeAngle(angle) {
    return THREE.MathUtils.euclideanModulo(angle + Math.PI, Math.PI * 2) - Math.PI;
}
function makeLine(points, color) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
}
const ROTATION_HANDLE_OFFSET = 3.7;
function addLogoTransformControls(model) {
    const lid = model.getObjectByName('holder-lid');
    const logo = model.getObjectByName('lid-svg-logo');
    const modifier = model.getObjectByName('lid-svg-modifier');
    if (!lid || !logo || !(modifier instanceof THREE.Mesh))
        return;
    modifier.geometry.computeBoundingBox();
    const box = modifier.geometry.boundingBox;
    if (!box)
        return;
    const controls = new THREE.Group();
    controls.name = 'logo-transform-controls';
    controls.userData = { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z };
    const frameY = -0.22;
    const frameColor = '#e8ed62';
    const outline = makeLine([
        box.min.x, frameY, box.min.z, box.max.x, frameY, box.min.z,
        box.max.x, frameY, box.min.z, box.max.x, frameY, box.max.z,
        box.max.x, frameY, box.max.z, box.min.x, frameY, box.max.z,
        box.min.x, frameY, box.max.z, box.min.x, frameY, box.min.z,
    ], frameColor);
    outline.name = 'logo-transform-outline';
    outline.renderOrder = 4;
    controls.add(outline);
    const moveSurface = new THREE.Mesh(new THREE.PlaneGeometry(box.max.x - box.min.x, box.max.z - box.min.z).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    moveSurface.name = 'logo-move-handle';
    moveSurface.position.y = frameY + 0.02;
    controls.add(moveSurface);
    for (const [x, z] of [[box.min.x, box.min.z], [box.min.x, box.max.z], [box.max.x, box.min.z], [box.max.x, box.max.z]]) {
        const handle = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.25, 1.2), new THREE.MeshBasicMaterial({ color: frameColor, depthTest: false }));
        handle.name = 'logo-scale-handle';
        handle.userData = { baseX: x, baseZ: z };
        handle.position.y = frameY;
        handle.renderOrder = 5;
        controls.add(handle);
    }
    const rotationStem = makeLine([0, frameY, 0, 0, frameY, 0], frameColor);
    rotationStem.name = 'logo-rotation-stem';
    rotationStem.renderOrder = 4;
    controls.add(rotationStem);
    const rotationHandle = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.2, 8, 28).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: frameColor, depthTest: false }));
    rotationHandle.name = 'logo-rotate-handle';
    rotationHandle.position.y = frameY;
    rotationHandle.renderOrder = 5;
    controls.add(rotationHandle);
    const rotationHitArea = new THREE.Mesh(new THREE.CircleGeometry(1.55, 28).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    rotationHitArea.name = 'logo-rotate-hit-area';
    rotationHitArea.position.y = frameY + 0.03;
    controls.add(rotationHitArea);
    lid.add(controls);
    syncLogoTransformControls(lid, logo);
}
function removeLogoTransformControls(lid) {
    const controls = lid.getObjectByName('logo-transform-controls');
    if (!controls)
        return;
    controls.removeFromParent();
    controls.traverse((object) => {
        if (!(object instanceof THREE.Mesh || object instanceof THREE.LineSegments))
            return;
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials)
            material.dispose();
    });
}
function syncLogoTransformControls(lid, logo) {
    const controls = lid.getObjectByName('logo-transform-controls');
    if (!controls)
        return;
    const { maxZ } = controls.userData;
    const scale = logo.scale.x;
    controls.position.x = logo.position.x;
    controls.position.z = logo.position.z;
    controls.rotation.y = logo.rotation.y;
    const outline = controls.getObjectByName('logo-transform-outline');
    if (outline)
        outline.scale.set(scale, 1, scale);
    controls.traverse((object) => {
        if (object.name === 'logo-scale-handle') {
            object.position.x = object.userData.baseX * scale;
            object.position.z = object.userData.baseZ * scale;
        }
    });
    const topZ = maxZ * scale;
    const rotationStem = controls.getObjectByName('logo-rotation-stem');
    const stemPosition = rotationStem?.geometry.getAttribute('position');
    if (stemPosition) {
        stemPosition.setXYZ(0, 0, -0.22, topZ);
        stemPosition.setXYZ(1, 0, -0.22, topZ + ROTATION_HANDLE_OFFSET);
        stemPosition.needsUpdate = true;
    }
    controls.traverse((object) => {
        if (object.name === 'logo-rotate-handle' || object.name === 'logo-rotate-hit-area') {
            object.position.z = topZ + ROTATION_HANDLE_OFFSET;
        }
    });
}
function interactionFor(object, lid) {
    let current = object;
    while (current && current !== lid) {
        if (current.name === 'logo-scale-handle')
            return 'scale';
        if (current.name === 'logo-rotate-handle' || current.name === 'logo-rotate-hit-area')
            return 'rotate';
        if (current.name === 'logo-move-handle')
            return 'move';
        current = current.parent;
    }
    return null;
}
function isLogoModifier(object, lid) {
    let current = object;
    while (current && current !== lid) {
        if (current.name === 'lid-svg-modifier')
            return true;
        current = current.parent;
    }
    return false;
}
function isTextEditingTarget(target) {
    return target instanceof HTMLElement
        && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

const MODEL_KEYS = ['depth', 'cellWidth', 'embossed', 'texture', 'fingerNotch', 'lidTolerance', 'part', 'logoSvg', 'logoScale', 'logoX', 'logoZ', 'logoRotation', 'logoForegroundOnly'];

function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Mounts the live preview in `container`. Call `update(props)` whenever the
 * configuration changes, where props holds every HolderConfig field plus
 * `assembled` and `resetToken`.
 */
export class LiveModelViewer {
    constructor(container, { onLogoTransformChange, onLogoRemove }) {
        this.container = container;
        this.onLogoTransformChange = onLogoTransformChange;
        this.onLogoRemove = onLogoRemove;
        this.model = null;
        this.props = null;
        this.hasFramed = false;
        this.previousLayout = '';
        this.previousResetToken = 0;
        this.previousAssembled = false;
        this.previousLogoSvg = null;
        this.selectedLogo = false;
        this.logoEditingEnabled = false;
        this.animationFrame = 0;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color('#24251f');
        const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 2000);
        camera.position.set(115, 82, 135);
        const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        container.appendChild(renderer.domElement);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.minDistance = 38;
        controls.maxDistance = 650;
        controls.target.set(0, 18, 0);
        controls.update();

        scene.add(new THREE.HemisphereLight('#fbfbef', '#2e3027', 2.15));
        scene.add(new THREE.AmbientLight('#f3f3e9', 0.55));
        const key = new THREE.DirectionalLight('#ffffff', 2.8);
        key.position.set(45, 85, 70);
        key.castShadow = true;
        scene.add(key);
        const fill = new THREE.DirectionalLight('#eef1a6', 1.1);
        fill.position.set(-60, 25, -45);
        scene.add(fill);

        const ground = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000), new THREE.ShadowMaterial({ color: '#000000', opacity: 0.28 }));
        ground.rotation.x = -Math.PI / 2;
        ground.receiveShadow = true;
        scene.add(ground);

        this.scene = scene;
        this.camera = camera;
        this.controls = controls;
        this.renderer = renderer;

        let resizeFrame = 0;
        let renderedWidth = 0;
        let renderedHeight = 0;
        const resize = () => {
            cancelAnimationFrame(resizeFrame);
            resizeFrame = requestAnimationFrame(() => {
                const { width, height } = container.getBoundingClientRect();
                if (!width || !height)
                    return;
                if (Math.abs(width - renderedWidth) < 0.5 && Math.abs(height - renderedHeight) < 0.5)
                    return;
                renderedWidth = width;
                renderedHeight = height;
                camera.aspect = width / height;
                camera.updateProjectionMatrix();
                renderer.setSize(width, height);
            });
        };
        new ResizeObserver(resize).observe(container);
        resize();

        const raycaster = new THREE.Raycaster();
        const pointer = new THREE.Vector2();
        const dragPoint = new THREE.Vector3();
        const lidSurface = new THREE.Plane();
        const lidNormal = new THREE.Vector3();
        let dragMode = null;
        let draggedLogo = null;
        const dragOffset = new THREE.Vector3();
        const dragVector = new THREE.Vector2();
        let startScale = 1;
        let startRotation = 0;
        let startAngle = 0;

        this.setLogoSelected = (selected) => {
            this.selectedLogo = selected;
            const lid = this.model?.getObjectByName('holder-lid');
            if (!lid)
                return;
            if (selected && this.logoEditingEnabled)
                addLogoTransformControls(this.model);
            else
                removeLogoTransformControls(lid);
        };
        const setPointerRay = (event) => {
            const bounds = renderer.domElement.getBoundingClientRect();
            pointer.set(((event.clientX - bounds.left) / bounds.width) * 2 - 1, -((event.clientY - bounds.top) / bounds.height) * 2 + 1);
            raycaster.setFromCamera(pointer, camera);
        };
        const lidPoint = (lid) => {
            const surfacePoint = lid.localToWorld(new THREE.Vector3(0, 0, 0));
            lidNormal.set(0, -1, 0).applyQuaternion(lid.getWorldQuaternion(new THREE.Quaternion())).normalize();
            lidSurface.setFromNormalAndCoplanarPoint(lidNormal, surfacePoint);
            if (!raycaster.ray.intersectPlane(lidSurface, dragPoint))
                return null;
            return lid.worldToLocal(dragPoint.clone());
        };
        const onPointerDown = (event) => {
            const lid = this.model?.getObjectByName('holder-lid');
            const logo = this.model?.getObjectByName('lid-svg-logo');
            if (event.button !== 0 || !lid || !logo || !this.logoEditingEnabled)
                return;
            setPointerRay(event);
            const intersections = raycaster.intersectObject(lid, true);
            const interaction = intersections
                .map((hit) => interactionFor(hit.object, lid))
                .find((kind) => kind !== null);
            if (!interaction) {
                this.setLogoSelected(intersections.some((hit) => isLogoModifier(hit.object, lid)));
                return;
            }
            const localPoint = lidPoint(lid);
            if (!localPoint)
                return;
            dragMode = interaction;
            draggedLogo = logo;
            dragOffset.set(logo.position.x - localPoint.x, 0, logo.position.z - localPoint.z);
            dragVector.set(localPoint.x - logo.position.x, localPoint.z - logo.position.z);
            startScale = logo.scale.x;
            startRotation = logo.rotation.y;
            startAngle = Math.atan2(dragVector.y, dragVector.x);
            controls.enabled = false;
            renderer.domElement.setPointerCapture(event.pointerId);
            renderer.domElement.style.cursor = 'grabbing';
            event.preventDefault();
            event.stopPropagation();
        };
        const onPointerMove = (event) => {
            if (!dragMode || !draggedLogo)
                return;
            const lid = this.model?.getObjectByName('holder-lid');
            if (!lid)
                return;
            setPointerRay(event);
            const localPoint = lidPoint(lid);
            if (!localPoint)
                return;
            if (dragMode === 'move') {
                draggedLogo.position.x = THREE.MathUtils.clamp(localPoint.x + dragOffset.x, -LOGO_POSITION_LIMIT, LOGO_POSITION_LIMIT);
                draggedLogo.position.z = THREE.MathUtils.clamp(localPoint.z + dragOffset.z, -LOGO_POSITION_LIMIT, LOGO_POSITION_LIMIT);
            }
            else {
                const vector = new THREE.Vector2(localPoint.x - draggedLogo.position.x, localPoint.z - draggedLogo.position.z);
                if (dragMode === 'scale') {
                    const startDistance = Math.max(0.5, dragVector.length());
                    const nextScale = startScale * vector.length() / startDistance;
                    // Deliberately unbounded: the artwork can extend beyond the lid.
                    // Resizing artwork must not alter the 0.2 mm printed modifier depth.
                    if (Number.isFinite(nextScale) && nextScale > 0.01)
                        draggedLogo.scale.set(nextScale, 1, nextScale);
                }
                else {
                    draggedLogo.rotation.y = normalizeAngle(startRotation - (Math.atan2(vector.y, vector.x) - startAngle));
                }
            }
            syncLogoTransformControls(lid, draggedLogo);
        };
        const onPointerUp = (event) => {
            if (!dragMode || !draggedLogo)
                return;
            if (renderer.domElement.hasPointerCapture(event.pointerId))
                renderer.domElement.releasePointerCapture(event.pointerId);
            const transform = {
                x: draggedLogo.position.x,
                z: draggedLogo.position.z,
                scale: draggedLogo.scale.x,
                rotation: draggedLogo.rotation.y,
            };
            dragMode = null;
            draggedLogo = null;
            controls.enabled = true;
            renderer.domElement.style.cursor = '';
            this.onLogoTransformChange(transform);
        };
        const onKeyDown = (event) => {
            if (!this.selectedLogo || isTextEditingTarget(event.target) || (event.key !== 'Delete' && event.key !== 'Backspace'))
                return;
            event.preventDefault();
            this.setLogoSelected(false);
            this.onLogoRemove();
        };
        renderer.domElement.addEventListener('pointerdown', onPointerDown, true);
        renderer.domElement.addEventListener('pointermove', onPointerMove);
        renderer.domElement.addEventListener('pointerup', onPointerUp);
        renderer.domElement.addEventListener('pointercancel', onPointerUp);
        window.addEventListener('keydown', onKeyDown);

        const renderFrame = () => {
            controls.update();
            renderer.render(scene, camera);
            requestAnimationFrame(renderFrame);
        };
        renderFrame();
    }

    update(props) {
        const previous = this.props;
        const modelChanged = !previous
            || MODEL_KEYS.some((key) => previous[key] !== props[key])
            || previous.assembled !== props.assembled
            || previous.resetToken !== props.resetToken;
        this.props = { ...props };
        if (!modelChanged)
            return;

        this.logoEditingEnabled = props.assembled && props.part !== 'body';
        if (!this.logoEditingEnabled) {
            this.selectedLogo = false;
            const lid = this.model?.getObjectByName('holder-lid');
            if (lid)
                removeLogoTransformControls(lid);
        }

        cancelAnimationFrame(this.animationFrame);
        const { container, scene, camera, controls } = this;
        controls.enabled = true;

        const arrangementChanged = Boolean(this.model)
            && props.part === 'both'
            && this.previousAssembled !== props.assembled;
        const previousArrangement = this.previousAssembled ? 'assembled' : 'print';
        const cameraStart = camera.position.clone();
        const controlsTargetStart = controls.target.clone();

        if (this.previousLogoSvg !== props.logoSvg) {
            this.selectedLogo = false;
            this.previousLogoSvg = props.logoSvg;
        }
        if (this.model) {
            scene.remove(this.model);
            disposeHolderModel(this.model);
        }
        const config = Object.fromEntries(MODEL_KEYS.map((key) => [key, props[key]]));
        const model = buildHolderModel(config, {
            arrangement: props.assembled && props.part === 'both' ? 'assembled' : 'print',
            preview: true,
        });
        this.model = model;
        scene.add(model);
        if (props.assembled && props.part !== 'body' && this.selectedLogo)
            addLogoTransformControls(model);

        const layoutKey = `${props.part}|${props.depth}|${props.resetToken}`;
        if (arrangementChanged) {
            const body = model.getObjectByName('holder-body');
            const lid = model.getObjectByName('holder-lid');
            applyHolderArrangement(model, props.depth, 'print');
            model.updateMatrixWorld(true);
            const printBody = capturePose(body);
            const printLid = capturePose(lid);
            const bodyBox = new THREE.Box3().setFromObject(body);
            const lidBox = new THREE.Box3().setFromObject(lid);
            const lidRadialClearance = Math.hypot(Math.max(Math.abs(lidBox.min.y - printLid.position.y), Math.abs(lidBox.max.y - printLid.position.y)), Math.max(Math.abs(lidBox.min.z - printLid.position.z), Math.abs(lidBox.max.z - printLid.position.z)));
            const rotationY = bodyBox.max.y + lidRadialClearance + 3;
            applyHolderArrangement(model, props.depth, 'assembled');
            model.updateMatrixWorld(true);
            const assembledBody = capturePose(body);
            const assembledLid = capturePose(lid);
            const hoverY = assembledLid.position.y + LID_PLUG_HEIGHT + 4;
            const pose = (progress) => {
                applyAssemblyProgress(body, lid, printBody, assembledBody, printLid, assembledLid, rotationY, hoverY, progress);
                model.updateMatrixWorld(true);
            };
            const endProgress = props.assembled ? 1 : 0;
            pose(endProgress);
            fitCamera(container, model, camera, controls, true);
            const cameraEnd = camera.position.clone();
            const controlsTargetEnd = controls.target.clone();
            // The rotation stage has the widest/tallest silhouette, so use it for
            // the roomy intermediate camera framing.
            pose(0.32);
            fitCamera(container, model, camera, controls, true);
            const cameraStage = camera.position.clone();
            const controlsTargetStage = controls.target.clone();
            pose(previousArrangement === 'assembled' ? 1 : 0);
            camera.position.copy(cameraStart);
            controls.target.copy(controlsTargetStart);
            controls.update();

            if (prefersReducedMotion()) {
                pose(endProgress);
                camera.position.copy(cameraEnd);
                controls.target.copy(controlsTargetEnd);
                controls.update();
            }
            else {
                const startedAt = performance.now();
                const duration = 1900;
                controls.enabled = false;
                const animateAssembly = (now) => {
                    const progress = Math.min(1, (now - startedAt) / duration);
                    applyAssemblyProgress(body, lid, printBody, assembledBody, printLid, assembledLid, rotationY, hoverY, props.assembled ? progress : 1 - progress);
                    const cameraToStage = segmentProgress(progress, 0, props.assembled ? 0.22 : 0.28);
                    const cameraToEnd = segmentProgress(progress, props.assembled ? 0.78 : 0.82, 1);
                    if (cameraToEnd === 0) {
                        camera.position.lerpVectors(cameraStart, cameraStage, cameraToStage);
                        controls.target.lerpVectors(controlsTargetStart, controlsTargetStage, cameraToStage);
                    }
                    else {
                        camera.position.lerpVectors(cameraStage, cameraEnd, cameraToEnd);
                        controls.target.lerpVectors(controlsTargetStage, controlsTargetEnd, cameraToEnd);
                    }
                    controls.update();
                    if (progress < 1)
                        this.animationFrame = requestAnimationFrame(animateAssembly);
                    else
                        controls.enabled = true;
                };
                this.animationFrame = requestAnimationFrame(animateAssembly);
            }
            this.hasFramed = true;
        }
        else if (this.previousLayout !== layoutKey) {
            const resetRequested = this.previousResetToken !== props.resetToken;
            fitCamera(container, model, camera, controls, this.hasFramed && !resetRequested);
            const cameraEnd = camera.position.clone();
            const controlsTargetEnd = controls.target.clone();
            if (resetRequested && !prefersReducedMotion()) {
                // fitCamera establishes the default starting view. Restore the user's
                // current view, then ease to that position instead of snapping there.
                camera.position.copy(cameraStart);
                controls.target.copy(controlsTargetStart);
                controls.update();
                const startedAt = performance.now();
                const duration = 420;
                controls.enabled = false;
                const animateReset = (now) => {
                    const progress = segmentProgress((now - startedAt) / duration, 0, 1);
                    camera.position.lerpVectors(cameraStart, cameraEnd, progress);
                    controls.target.lerpVectors(controlsTargetStart, controlsTargetEnd, progress);
                    controls.update();
                    if (progress < 1)
                        this.animationFrame = requestAnimationFrame(animateReset);
                    else
                        controls.enabled = true;
                };
                this.animationFrame = requestAnimationFrame(animateReset);
            }
            this.hasFramed = true;
        }
        this.previousLayout = layoutKey;
        this.previousResetToken = props.resetToken;
        this.previousAssembled = props.assembled;
    }
}
