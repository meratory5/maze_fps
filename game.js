class MazeGenerator {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.maze = Array.from({length: h}, () => Array(w).fill(1));
  }

  generate() {
    const stack = [[1, 1]];
    this.maze[1][1] = 0;
    const dirs = [[0, 2], [2, 0], [0, -2], [-2, 0]];
    while (stack.length) {
      const [r, c] = stack[stack.length - 1];
      const shuffled = this.shuffle(dirs.slice());
      let progressed = false;
      for (const [dr, dc] of shuffled) {
        const nr = r + dr, nc = c + dc;
        if (nr > 0 && nr < this.h - 1 && nc > 0 && nc < this.w - 1 && this.maze[nr][nc] === 1) {
          this.maze[nr][nc] = 0;
          this.maze[r + dr / 2][c + dc / 2] = 0;
          stack.push([nr, nc]);
          progressed = true;
          break;
        }
      }
      if (!progressed) stack.pop();
    }
    return this.maze;
  }

  shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  findFarthestPoint(sr, sc) {
    const vis = Array.from({length: this.h}, () => Array(this.w).fill(false));
    const q = [[sr, sc, 0]];
    vis[sr][sc] = true;
    let far = [sr, sc], maxd = 0;
    while (q.length) {
      const [r, c, d] = q.shift();
      if (d > maxd) {
        maxd = d;
        far = [r, c];
      }
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nc >= 0 && nr < this.h && nc < this.w && !vis[nr][nc] && this.maze[nr][nc] === 0) {
          vis[nr][nc] = true;
          q.push([nr, nc, d + 1]);
        }
      }
    }
    return {row: far[0], col: far[1], distance: maxd};
  }

  findStartAndGoal() {
    const pathCells = [];
    for (let r = 1; r < this.h - 1; r++) {
      for (let c = 1; c < this.w - 1; c++) {
        if (this.maze[r][c] === 0) pathCells.push([r, c]);
      }
    }
    const start = pathCells[Math.floor(Math.random() * pathCells.length)];
    const goal = this.findFarthestPoint(start[0], start[1]);
    return {
      start: {row: start[0], col: start[1]},
      goal: {row: goal.row, col: goal.col},
      distance: goal.distance
    };
  }
}

class MazeGame {
  constructor(maze, start, goal) {
    this.maze = maze;
    this.mazeH = maze.length;
    this.mazeW = maze[0].length;
    this.start = start;
    this.goal = goal;

    this.playerX = this.start.col + 0.5;
    this.playerY = this.start.row + 0.5;
    this.playerAngle = 0;
    this.playerPitch = 0;

    this.goalX = this.goal.col + 0.5;
    this.goalY = this.goal.row + 0.5;

    // ゴールの光源（オレンジ色）
    this.goalLightX = this.goalX;
    this.goalLightY = this.goalY;
    this.goalLightHeight = 5.0;
    this.goalLightColor = [1.0, 0.7, 0.3]; // オレンジ

    // スタートの光源（ほぼ白色）
    this.startLightX = this.playerX;
    this.startLightY = this.playerY;
    this.startLightHeight = 5.0;
    this.startLightColor = [1.0, 1.0, 0.95]; // ほぼ白

    this.fov = Math.PI / 2; // 90度の視野角（より広い視野）
    this.moveSpeed = 0.05;
    this.turnSpeed = 0.0025;
    this.maxDepth = 18;

    this.canvas = document.getElementById('mainCanvas');
    this.minimap = document.getElementById('minimap');
    this.minimapCtx = this.minimap ? this.minimap.getContext('2d') : null;
    this.infoEl = document.getElementById('info');
    this.winEl = document.getElementById('winMessage');

    // WebGL初期化
    this.initWebGL();
    this.resizeCanvas();

    if (this.minimapCtx) {
      this.minimap.width = this.mazeW * 4 + 6;
      this.minimap.height = this.mazeH * 4 + 6;
    }

    this.keys = {};
    this.mouseLocked = false;
    this.debugMode = false;
    this.fisheyeMode = false; // 魚眼モード

    this.maxMouseDelta = 80;
    this.smoothAlpha = 0.25;
    this.smoothedDX = 0;
    this.smoothedDY = 0;

    this.frameCount = 0;

    this.setupControls();
    this.waitingReset = false;
    this.animate();
  }

  initWebGL() {
    const gl = this.canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: false
    });

    if (!gl) {
      alert('WebGL not supported');
      return;
    }

    this.gl = gl;

    // 頂点シェーダー（全画面四角形を描画）
    const vertexShaderSource = `
      attribute vec2 a_position;
      varying vec2 v_uv;

      void main() {
        v_uv = a_position * 0.5 + 0.5;
        gl_Position = vec4(a_position, 0.0, 1.0);
      }
    `;

    // フラグメントシェーダー（DDAレイキャスティング）
    const fragmentShaderSource = `
      precision highp float;

      varying vec2 v_uv;

      uniform vec2 u_resolution;
      uniform vec2 u_playerPos;
      uniform float u_playerAngle;
      uniform float u_playerPitch;
      uniform float u_fov;
      uniform vec2 u_goalPos;
      uniform vec2 u_goalLightPos;
      uniform float u_goalLightHeight;
      uniform vec3 u_goalLightColor;
      uniform vec2 u_startLightPos;
      uniform float u_startLightHeight;
      uniform vec3 u_startLightColor;
      uniform sampler2D u_mazeTexture;
      uniform sampler2D u_wallTexture;
      uniform sampler2D u_floorTexture;
      uniform vec2 u_mazeSize;
      uniform float u_maxDepth;
      uniform bool u_fisheyeMode;

      const float PI = 3.14159265359;
      const float WALL_HEIGHT = 0.9;
      const vec3 SKY_COLOR = vec3(0.416, 0.478, 0.541);
      const vec3 WALL_COLOR_BASE = vec3(0.961, 0.961, 0.961);
      const vec3 FLOOR_COLOR = vec3(0.784, 0.784, 0.784);
      const vec3 GOAL_COLOR = vec3(1.0, 0.627, 0.125);

      // 簡単なハッシュ関数
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      // 2Dノイズ関数（タイリング対応）
      float noise(vec2 p) {
        // 水平方向（x）のみ8でタイリング、垂直方向（y）は256でタイリング
        p = vec2(mod(p.x, 8.0), mod(p.y, 256.0));

        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);

        float a = hash(i);
        float b = hash(mod(i + vec2(1.0, 0.0), vec2(8.0, 256.0)));
        float c = hash(mod(i + vec2(0.0, 1.0), vec2(8.0, 256.0)));
        float d = hash(mod(i + vec2(1.0, 1.0), vec2(8.0, 256.0)));

        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      // フラクタルブラウン運動（FBM）で雲を生成
      float fbm(vec2 p) {
        float value = 0.0;
        float amplitude = 0.5;
        float frequency = 1.0;

        for (int i = 0; i < 4; i++) {
          value += amplitude * noise(p * frequency);
          frequency *= 2.0;
          amplitude *= 0.5;
        }

        return value;
      }

      // 空の色を雲付きで取得（3D方向ベクトルに基づくtriplanar mapping）
      vec3 getSkyColor(vec3 rayDirection) {
        // 3D方向ベクトルの絶対値でブレンドウェイトを計算
        vec3 blendWeights = abs(rayDirection);
        blendWeights = blendWeights / (blendWeights.x + blendWeights.y + blendWeights.z);

        // 各軸方向の2D投影面でノイズをサンプリング
        // XY平面（上下を見たとき）
        float cloudXY = fbm(rayDirection.xy * 4.0);

        // XZ平面（南北を見たとき）
        float cloudXZ = fbm(rayDirection.xz * 4.0);

        // YZ平面（東西を見たとき）
        float cloudYZ = fbm(rayDirection.yz * 4.0);

        // ブレンドウェイトで3つの投影を混合
        float cloudPattern = cloudXY * blendWeights.z +
                            cloudXZ * blendWeights.y +
                            cloudYZ * blendWeights.x;

        // 雲の密度を調整
        float cloudDensity = smoothstep(0.4, 0.8, cloudPattern);

        // 雲の色（白～グレー）
        vec3 cloudColor = vec3(0.9, 0.92, 0.95);

        // 空と雲をブレンド
        return mix(SKY_COLOR, cloudColor, cloudDensity * 0.6);
      }

      // DDAレイキャスト（Wolfenstein 3Dスタイル）
      vec4 raycastDDA(vec2 rayOrigin, vec2 rayDir) {
        vec2 mapPos = floor(rayOrigin);

        vec2 deltaDist = abs(vec2(1.0) / rayDir);
        vec2 step = sign(rayDir);
        vec2 sideDist = (sign(rayDir) * (mapPos - rayOrigin) + (sign(rayDir) * 0.5) + 0.5) * deltaDist;

        float perpWallDist = 0.0;
        int side = 0;
        bool hit = false;

        // DDアルゴリズム
        for (int i = 0; i < 200; i++) {
          // 境界チェック
          if (mapPos.x < 0.0 || mapPos.x >= u_mazeSize.x ||
              mapPos.y < 0.0 || mapPos.y >= u_mazeSize.y) {
            break;
          }

          // テクスチャから迷路データを読み取る
          vec2 texCoord = (mapPos + vec2(0.5)) / u_mazeSize;
          vec4 mazeData = texture2D(u_mazeTexture, texCoord);

          // 壁を検出（赤チャンネルが1.0なら壁）
          if (mazeData.r > 0.5) {
            hit = true;
            break;
          }

          // 次のグリッド交差点へ進む
          if (sideDist.x < sideDist.y) {
            sideDist.x += deltaDist.x;
            mapPos.x += step.x;
            perpWallDist = sideDist.x - deltaDist.x;
            side = 0;
          } else {
            sideDist.y += deltaDist.y;
            mapPos.y += step.y;
            perpWallDist = sideDist.y - deltaDist.y;
            side = 1;
          }

          if (perpWallDist > u_maxDepth) {
            break;
          }
        }

        if (hit) {
          // stepの情報も返す（法線ベクトル計算に必要）
          float stepValue = (side == 0) ? step.x : step.y;
          return vec4(perpWallDist, float(side), 1.0, stepValue);
        } else {
          return vec4(u_maxDepth, 0.0, 0.0, 0.0);
        }
      }

      void main() {
        vec2 uv = v_uv;
        float aspectRatio = u_resolution.x / u_resolution.y;

        // 視点の高さ（0.0=床, 1.0=天井, 0.7=目の高さ）
        const float EYE_HEIGHT = 0.7;

        // スクリーン座標を-1～1に正規化（中心が0）
        float screenX = (uv.x - 0.5) * 2.0;
        float screenY = (uv.y - 0.5) * 2.0;

        // 魚眼モードの場合、最初から円形を仮定
        if (u_fisheyeMode) {
          // アスペクト比補正してピクセル空間を正方形にする
          vec2 circleCoord;
          if (aspectRatio >= 1.0) {
            // 横長画面：縦を基準に正方形にする
            circleCoord = vec2(screenX * aspectRatio, screenY);
          } else {
            // 縦長画面：横を基準に正方形にする
            circleCoord = vec2(screenX, screenY / aspectRatio);
          }

          // 中心からの距離
          float radius = length(circleCoord);

          // 円の外側は黒（半径1.0の円形窓）
          if (radius > 1.0) {
            gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
          }

          // 方位角
          float azimuth = atan(circleCoord.y, circleCoord.x);

          // 魚眼投影：距離を視野角に変換
          float fisheyeFov = PI * 0.95; // 180度に近い広角
          float theta = radius * fisheyeFov / 2.0;

          // 投影面での距離
          float r = tan(theta);

          // 投影面での座標（これを直接screenX, screenYとして使う）
          // アスペクト比補正を戻さないことで、画面比に依存しない円形レンダリングを実現
          screenX = r * cos(azimuth);
          screenY = r * sin(azimuth);
        } else {
          // 通常モード：短辺FOV固定（モノの見え方が画面比に依存しない）
          float tanHalfFov = tan(u_fov / 2.0);
          if (aspectRatio >= 1.0) {
            // 横長画面：垂直FOVを固定、水平FOVは広くなる
            screenX *= tanHalfFov * aspectRatio;
            screenY *= tanHalfFov;
          } else {
            // 縦長画面：水平FOVを固定、垂直FOVは広くなる
            screenX *= tanHalfFov;
            screenY *= tanHalfFov / aspectRatio;
          }
        }

        // カメラの3D基底ベクトルを計算
        // forward: カメラが向いている方向
        vec3 forward = vec3(
          cos(u_playerPitch) * cos(u_playerAngle),
          cos(u_playerPitch) * sin(u_playerAngle),
          sin(u_playerPitch)
        );

        // right: カメラの右方向（ワールドのZ軸と直交）
        vec3 worldUp = vec3(0.0, 0.0, 1.0);
        vec3 right;

        // 真上や真下を向いている場合の特別処理
        if (abs(u_playerPitch) > 1.5) {
          // ほぼ真上または真下：別の基準ベクトルを使用
          vec3 worldForward = vec3(cos(u_playerAngle), sin(u_playerAngle), 0.0);
          right = normalize(cross(worldForward, worldUp));
        } else {
          right = normalize(cross(forward, worldUp));
        }

        // up: カメラの上方向（念のため正規化）
        vec3 up = normalize(cross(right, forward));

        // 3Dレイ方向を計算（screenXを反転して左右のみ反転）
        vec3 rayDir3D = normalize(forward + (-screenX) * right + screenY * up);

        // 2Dレイ方向（水平面への投影）
        // 真上や真下を向いた時の対策
        vec2 rayDir;
        float xyLength = length(rayDir3D.xy);
        if (xyLength < 0.001) {
          // ほぼ真上または真下を向いている場合、プレイヤーの水平向きを使用
          rayDir = vec2(cos(u_playerAngle), sin(u_playerAngle));
        } else {
          rayDir = normalize(rayDir3D.xy);
        }

        // DDAレイキャスト実行
        vec4 rayResult = raycastDDA(u_playerPos, rayDir);
        float distance = rayResult.x;
        int side = int(rayResult.y);
        bool hit = rayResult.z > 0.5;
        float stepValue = rayResult.w;

        vec3 color;

        // 3Dレイが壁の位置に到達するまでの実際の距離
        // rayDir3D.xyの長さが1でないので、正規化された2D距離から3D距離を計算
        float horizontalComponent = length(rayDir3D.xy);
        float distance3D = distance * length(rayDir3D) / horizontalComponent;

        // 壁の位置での高さ
        float hitHeight = EYE_HEIGHT + distance3D * rayDir3D.z;

        if (hit && distance < u_maxDepth) {
          // 壁の実際の位置（2D）
          vec2 wallPos = u_playerPos + rayDir * distance;

          // 壁の範囲内かチェック（0.0～WALL_HEIGHT）
          if (hitHeight >= 0.0 && hitHeight <= WALL_HEIGHT) {
            // 壁を描画

            // 壁の法線ベクトルを計算（視点非依存）
            // stepValueは、レイが進んだ方向（-1または1）
            // 法線は、壁の外側（通路側）を向く
            vec2 wallNormal;
            if (side == 0) {
              // X方向の壁（垂直）
              wallNormal = vec2(-stepValue, 0.0);
            } else {
              // Y方向の壁（水平）
              wallNormal = vec2(0.0, -stepValue);
            }

            // 壁のテクスチャ座標を計算
            float wallX;
            if (side == 0) {
              wallX = wallPos.y;
            } else {
              wallX = wallPos.x;
            }
            wallX = fract(wallX);

            // 壁の高さ方向のテクスチャ座標（実際の3D高さベース）
            float wallY = hitHeight / WALL_HEIGHT;

            // 壁の3D高さ（照明計算用）
            float wallHeight = hitHeight;

            // テクスチャから色を取得
            vec3 texColor = texture2D(u_wallTexture, vec2(wallX, wallY)).rgb;

            // 環境光
            float ambientLight = 0.12;
            vec3 totalLight = vec3(ambientLight);

            // 2つの光源を処理
            vec2 lightPositions[2];
            float lightHeights[2];
            vec3 lightColors[2];
            lightPositions[0] = u_goalLightPos;
            lightHeights[0] = u_goalLightHeight;
            lightColors[0] = u_goalLightColor;
            lightPositions[1] = u_startLightPos;
            lightHeights[1] = u_startLightHeight;
            lightColors[1] = u_startLightColor;

            for (int i = 0; i < 2; i++) {
              vec2 toLightVec = lightPositions[i] - wallPos;
              float distToLight = length(toLightVec);
              vec2 toLightDir = toLightVec / distToLight;

              // Lambert反射
              float lambertFactor = max(0.0, dot(wallNormal, toLightDir));

              // 3D距離と仰角
              vec3 toLightVec3D = vec3(toLightVec, lightHeights[i] - wallHeight);
              float distToLight3D = length(toLightVec3D);
              float elevationAngle = atan(lightHeights[i] - wallHeight, distToLight);

              // 影判定
              vec2 shadowStart = wallPos + wallNormal * 0.01;
              vec4 shadowRay = raycastDDA(shadowStart, toLightDir);
              bool inShadow = false;
              if (shadowRay.z > 0.5) {
                float shadowDist2D = shadowRay.x;
                if (shadowDist2D < distToLight - 0.1) {
                  float rayHeight = wallHeight + tan(elevationAngle) * shadowDist2D;
                  if (rayHeight < WALL_HEIGHT) {
                    inShadow = true;
                  }
                }
              }

              float shadowFactor = inShadow ? 0.2 : 1.0;

              // 距離減衰（弱める = 遠くまで明るく）
              float attenuation = 1.0 / (1.0 + 0.05 * distToLight3D + 0.005 * distToLight3D * distToLight3D);

              // 拡散反射
              float diffuse = lambertFactor * shadowFactor * attenuation * 2.0;

              // 光源の色を反映
              totalLight += lightColors[i] * diffuse;
            }

            // ガンマ変換前のリニア色空間での色
            vec3 linearColor = texColor * totalLight;

            // ガンマ変換（弱める：2.2 → 1.4）
            vec3 finalColor = pow(linearColor, vec3(1.0 / 1.4));

            // フォグ効果を強化（2.0から開始、8.0で完全にフォグ、smoothstepで滑らか）
            float fogStart = 2.0;
            float fogEnd = 8.0;
            float fogFactor = smoothstep(fogStart, fogEnd, distance);
            // フォグの先の空の色（現在の視線方向）
            vec3 skyWithClouds = getSkyColor(rayDir3D);
            color = mix(finalColor, skyWithClouds, fogFactor);
          } else if (hitHeight > WALL_HEIGHT) {
            // 壁より上 = 空を描画
            color = getSkyColor(rayDir3D);
          } else {
            // 壁より下 = 床を描画
            // 床（高さ0）との交点までの3D距離を計算
            // hitHeight < 0.0 なので、視線は下向き
            float floorDist3D = -EYE_HEIGHT / rayDir3D.z;

            // 2D水平距離を計算
            float floorDist = floorDist3D * horizontalComponent;

            // 床の位置（2D）
            vec2 floorPos = u_playerPos + rayDir * floorDist;

            // 床のテクスチャ座標
            vec2 floorTexCoord = fract(floorPos);
            vec3 floorTexColor = texture2D(u_floorTexture, floorTexCoord).rgb;

            // 環境光
            float ambientLight = 0.12;
            vec3 totalFloorLight = vec3(ambientLight);

            // 2つの光源を処理
            vec2 lightPositions[2];
            float lightHeights[2];
            vec3 lightColors[2];
            lightPositions[0] = u_goalLightPos;
            lightHeights[0] = u_goalLightHeight;
            lightColors[0] = u_goalLightColor;
            lightPositions[1] = u_startLightPos;
            lightHeights[1] = u_startLightHeight;
            lightColors[1] = u_startLightColor;

            vec3 floorNormal = vec3(0.0, 0.0, 1.0);

            for (int i = 0; i < 2; i++) {
              vec2 toLightVec = lightPositions[i] - floorPos;
              float distToLight = length(toLightVec);
              vec2 toLightDir = toLightVec / distToLight;

              // 3D距離
              float floorHeight = 0.0;
              vec3 toLightVec3D = vec3(toLightVec, lightHeights[i] - floorHeight);
              float distToLight3D = length(toLightVec3D);
              float elevationAngle = atan(lightHeights[i] - floorHeight, distToLight);

              // 影判定
              vec4 shadowRay = raycastDDA(floorPos + toLightDir * 0.01, toLightDir);
              bool inShadow = false;
              if (shadowRay.z > 0.5) {
                float shadowDist2D = shadowRay.x;
                if (shadowDist2D < distToLight - 0.1) {
                  float rayHeight = floorHeight + tan(elevationAngle) * shadowDist2D;
                  if (rayHeight < WALL_HEIGHT) {
                    inShadow = true;
                  }
                }
              }

              float shadowFactor = inShadow ? 0.2 : 1.0;

              // 距離減衰（弱める = 遠くまで明るく）
              float attenuation = 1.0 / (1.0 + 0.05 * distToLight3D + 0.005 * distToLight3D * distToLight3D);

              // Lambert反射
              vec3 toLightDir3D = normalize(toLightVec3D);
              float lambertFactor = max(0.0, dot(floorNormal, toLightDir3D));
              float diffuse = lambertFactor * shadowFactor * attenuation * 2.0;

              totalFloorLight += lightColors[i] * diffuse;
            }

            // ガンマ変換前のリニア色空間での色
            vec3 linearColor = floorTexColor * totalFloorLight;

            // ガンマ変換（弱める：2.2 → 1.4）
            vec3 finalColor = pow(linearColor, vec3(1.0 / 1.4));

            // フォグ効果を強化（2.0から開始、8.0で完全にフォグ、smoothstepで滑らか）
            float fogStart = 2.0;
            float fogEnd = 8.0;
            float fogFactor = smoothstep(fogStart, fogEnd, floorDist);
            // フォグの先の空の色（床の視線方向）
            vec3 skyWithClouds = getSkyColor(rayDir3D);
            color = mix(finalColor, skyWithClouds, fogFactor);
          }
        } else {
          // 壁がない場合
          // 視線が上向きか下向きかで空/床を判定
          if (rayDir3D.z >= 0.0) {
            // 上向き = 空を描画
            color = getSkyColor(rayDir3D);
          } else {
            // 下向き = 床を描画
            // 床（高さ0）との交点までの3D距離を計算
            float floorDist3D = -EYE_HEIGHT / rayDir3D.z;

            // 2D水平距離を計算
            float floorDist = floorDist3D * horizontalComponent;

            // 床の位置（2D）
            vec2 floorPos = u_playerPos + rayDir * floorDist;

            // 床のテクスチャ座標
            vec2 floorTexCoord = fract(floorPos);
            vec3 floorTexColor = texture2D(u_floorTexture, floorTexCoord).rgb;

            // 環境光
            float ambientLight = 0.12;
            vec3 totalFloorLight = vec3(ambientLight);

            // 2つの光源を処理
            vec2 lightPositions[2];
            float lightHeights[2];
            vec3 lightColors[2];
            lightPositions[0] = u_goalLightPos;
            lightHeights[0] = u_goalLightHeight;
            lightColors[0] = u_goalLightColor;
            lightPositions[1] = u_startLightPos;
            lightHeights[1] = u_startLightHeight;
            lightColors[1] = u_startLightColor;

            vec3 floorNormal = vec3(0.0, 0.0, 1.0);

            for (int i = 0; i < 2; i++) {
              vec2 toLightVec = lightPositions[i] - floorPos;
              float distToLight = length(toLightVec);
              vec2 toLightDir = toLightVec / distToLight;

              // 3D距離
              float floorHeight = 0.0;
              vec3 toLightVec3D = vec3(toLightVec, lightHeights[i] - floorHeight);
              float distToLight3D = length(toLightVec3D);
              float elevationAngle = atan(lightHeights[i] - floorHeight, distToLight);

              // 影判定
              vec4 shadowRay = raycastDDA(floorPos + toLightDir * 0.01, toLightDir);
              bool inShadow = false;
              if (shadowRay.z > 0.5) {
                float shadowDist2D = shadowRay.x;
                if (shadowDist2D < distToLight - 0.1) {
                  float rayHeight = floorHeight + tan(elevationAngle) * shadowDist2D;
                  if (rayHeight < WALL_HEIGHT) {
                    inShadow = true;
                  }
                }
              }

              float shadowFactor = inShadow ? 0.2 : 1.0;

              // 距離減衰（弱める = 遠くまで明るく）
              float attenuation = 1.0 / (1.0 + 0.05 * distToLight3D + 0.005 * distToLight3D * distToLight3D);

              // Lambert反射
              vec3 toLightDir3D = normalize(toLightVec3D);
              float lambertFactor = max(0.0, dot(floorNormal, toLightDir3D));
              float diffuse = lambertFactor * shadowFactor * attenuation * 2.0;

              totalFloorLight += lightColors[i] * diffuse;
            }

            // ガンマ変換前のリニア色空間での色
            vec3 linearColor = floorTexColor * totalFloorLight;

            // ガンマ変換（弱める：2.2 → 1.4）
            vec3 finalColor = pow(linearColor, vec3(1.0 / 1.4));

            // フォグ効果を強化（2.0から開始、8.0で完全にフォグ、smoothstepで滑らか）
            float fogStart = 2.0;
            float fogEnd = 8.0;
            float fogFactor = smoothstep(fogStart, fogEnd, floorDist);
            // フォグの先の空の色（床の視線方向）
            vec3 skyWithClouds = getSkyColor(rayDir3D);
            color = mix(finalColor, skyWithClouds, fogFactor);
          }
        }

        // ゴールポールの描画
        vec2 toGoal = u_goalPos - u_playerPos;
        float goalDist2D = length(toGoal);

        // ゴールへの2D方向
        vec2 toGoalDir = toGoal / goalDist2D;

        // 現在のレイがゴールに近いかチェック（2D）
        float crossDist = abs(toGoal.x * rayDir.y - toGoal.y * rayDir.x);

        // レイがゴールの位置を通過する距離
        float alongDist = dot(toGoal, rayDir);

        // レイがゴールに十分近く、前方にある場合
        if (alongDist > 0.0 && crossDist < 0.1) {
          // このレイがゴールの位置に到達したときの高さ
          float goalDist3D = alongDist * length(rayDir3D) / horizontalComponent;
          float heightAtGoal = EYE_HEIGHT + goalDist3D * rayDir3D.z;

          // ポールは地面（高さ0.0）から上に伸びる
          // ポールの高さ範囲内かチェック
          if (heightAtGoal >= 0.0 && heightAtGoal <= 10.0) {
            // 3D距離を使ってポールの太さを計算
            float dist3D = sqrt(alongDist * alongDist + (heightAtGoal - EYE_HEIGHT) * (heightAtGoal - EYE_HEIGHT));
            float poleWidth = max(0.02, 0.05 / max(dist3D, 1.0));

            // ポールの幅をチェック
            if (crossDist < poleWidth) {
              // ポールが壁より手前にある、または壁がない場合
              if (alongDist < distance || !hit) {
                // 全体を描画
                color = GOAL_COLOR;
              } else {
                // ポールが壁より奥にある場合、壁の上端より上の部分だけ描画
                if (hit && hitHeight > WALL_HEIGHT) {
                  color = GOAL_COLOR;
                }
              }
            }
          }
        }

        gl_FragColor = vec4(color, 1.0);
      }
    `;

    // シェーダーをコンパイル
    const vertexShader = this.compileShader(gl, gl.VERTEX_SHADER, vertexShaderSource);
    const fragmentShader = this.compileShader(gl, gl.FRAGMENT_SHADER, fragmentShaderSource);

    // プログラムを作成
    const program = gl.createProgram();
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('Program link failed:', gl.getProgramInfoLog(program));
      return;
    }

    this.program = program;
    gl.useProgram(program);

    // 全画面四角形を作成
    const positions = new Float32Array([
      -1, -1,
       1, -1,
      -1,  1,
       1,  1
    ]);

    const positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);

    const a_position = gl.getAttribLocation(program, 'a_position');
    gl.enableVertexAttribArray(a_position);
    gl.vertexAttribPointer(a_position, 2, gl.FLOAT, false, 0, 0);

    // ユニフォーム位置を取得
    this.u_resolution = gl.getUniformLocation(program, 'u_resolution');
    this.u_playerPos = gl.getUniformLocation(program, 'u_playerPos');
    this.u_playerAngle = gl.getUniformLocation(program, 'u_playerAngle');
    this.u_playerPitch = gl.getUniformLocation(program, 'u_playerPitch');
    this.u_fov = gl.getUniformLocation(program, 'u_fov');
    this.u_goalPos = gl.getUniformLocation(program, 'u_goalPos');
    this.u_goalLightPos = gl.getUniformLocation(program, 'u_goalLightPos');
    this.u_goalLightHeight = gl.getUniformLocation(program, 'u_goalLightHeight');
    this.u_goalLightColor = gl.getUniformLocation(program, 'u_goalLightColor');
    this.u_startLightPos = gl.getUniformLocation(program, 'u_startLightPos');
    this.u_startLightHeight = gl.getUniformLocation(program, 'u_startLightHeight');
    this.u_startLightColor = gl.getUniformLocation(program, 'u_startLightColor');
    this.u_mazeTexture = gl.getUniformLocation(program, 'u_mazeTexture');
    this.u_wallTexture = gl.getUniformLocation(program, 'u_wallTexture');
    this.u_floorTexture = gl.getUniformLocation(program, 'u_floorTexture');
    this.u_mazeSize = gl.getUniformLocation(program, 'u_mazeSize');
    this.u_maxDepth = gl.getUniformLocation(program, 'u_maxDepth');
    this.u_fisheyeMode = gl.getUniformLocation(program, 'u_fisheyeMode');

    // 迷路データをテクスチャとして作成
    this.createMazeTexture();
    // 壁と床のテクスチャを作成
    this.createWallTexture();
    this.createFloorTexture();
  }

  compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('Shader compile failed:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }

    return shader;
  }

  createMazeTexture() {
    const gl = this.gl;

    // 迷路データをRGBAテクスチャに変換
    const data = new Uint8Array(this.mazeW * this.mazeH * 4);

    for (let y = 0; y < this.mazeH; y++) {
      for (let x = 0; x < this.mazeW; x++) {
        const idx = (y * this.mazeW + x) * 4;
        const isWall = this.maze[y][x] === 1;

        // 赤チャンネル: 壁かどうか（1.0 = 壁, 0.0 = 通路）
        data[idx + 0] = isWall ? 255 : 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      }
    }

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);

    // UNPACK_ALIGNMENTを1に設定（要件3）
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      this.mazeW,
      this.mazeH,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      data
    );

    // ニアレストネイバー補間（ピクセルパーフェクト）
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.mazeTexture = texture;
  }

  createWallTexture() {
    const gl = this.gl;
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    // 背景
    ctx.fillStyle = '#1e1e28';
    ctx.fillRect(0, 0, size, size);

    // タイル模様
    const tileSize = 64;
    for (let y = 0; y < size; y += tileSize) {
      for (let x = 0; x < size; x += tileSize) {
        if ((x / tileSize + y / tileSize) % 2 === 0) {
          ctx.fillStyle = '#282832';
        } else {
          ctx.fillStyle = '#191923';
        }
        ctx.fillRect(x, y, tileSize, tileSize);

        // タイルの枠線
        ctx.strokeStyle = '#3c5064';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, tileSize, tileSize);
      }
    }

    // ノイズを追加
    const imageData = ctx.getImageData(0, 0, size, size);
    for (let i = 0; i < imageData.data.length; i += 4) {
      const noise = (Math.random() - 0.5) * 15;
      imageData.data[i] += noise;
      imageData.data[i + 1] += noise;
      imageData.data[i + 2] += noise;
    }
    ctx.putImageData(imageData, 0, 0);

    // テクスチャを作成
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

    this.wallTexture = texture;
  }

  createFloorTexture() {
    const gl = this.gl;
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    // 地面の基本色
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(0, 0, size, size);

    // タイル模様
    const tileSize = 64;
    for (let y = 0; y < size; y += tileSize) {
      for (let x = 0; x < size; x += tileSize) {
        if ((x / tileSize + y / tileSize) % 2 === 0) {
          ctx.fillStyle = '#333333';
        } else {
          ctx.fillStyle = '#222222';
        }
        ctx.fillRect(x, y, tileSize, tileSize);

        // タイルの枠線
        ctx.strokeStyle = '#444444';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, tileSize, tileSize);
      }
    }

    // ノイズを追加
    const imageData = ctx.getImageData(0, 0, size, size);
    for (let i = 0; i < imageData.data.length; i += 4) {
      const noise = (Math.random() - 0.5) * 20;
      imageData.data[i] += noise;
      imageData.data[i + 1] += noise;
      imageData.data[i + 2] += noise;
    }
    ctx.putImageData(imageData, 0, 0);

    // テクスチャを作成
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

    this.floorTexture = texture;
  }

  resizeCanvas() {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;

    if (this.gl) {
      this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }

    this.renderWidth = this.canvas.width;
    this.renderHeight = this.canvas.height;
    this.vfov = this.fov * (this.renderHeight / this.renderWidth);
  }

  setupControls() {
    document.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      this.keys[k] = true;
      if (k === 'r') {
        location.reload(); // リセット
      }
      if (k === 'v') {
        this.fisheyeMode = !this.fisheyeMode;
        console.log('Fisheye mode:', this.fisheyeMode ? 'ON' : 'OFF');
      }
      if (k === 'm') {
        this.debugMode = !this.debugMode;
        if (this.minimap) this.minimap.style.display = this.debugMode ? 'block' : 'none';
      }
    });
    document.addEventListener('keyup', (e) => {
      this.keys[e.key.toLowerCase()] = false;
    });

    this.canvas.addEventListener('click', () => {
      if (!this.mouseLocked) this.canvas.requestPointerLock();
    });
    document.addEventListener('pointerlockchange', () => {
      this.mouseLocked = document.pointerLockElement === this.canvas;
    });

    document.addEventListener('mousemove', (e) => {
      if (!this.mouseLocked) return;
      let dx = e.movementX || 0;
      let dy = e.movementY || 0;
      if (!Number.isFinite(dx)) dx = 0;
      if (!Number.isFinite(dy)) dy = 0;
      dx = Math.max(-this.maxMouseDelta, Math.min(this.maxMouseDelta, dx));
      dy = Math.max(-this.maxMouseDelta, Math.min(this.maxMouseDelta, dy));
      this.smoothedDX = this.smoothAlpha * dx + (1 - this.smoothAlpha) * this.smoothedDX;
      this.smoothedDY = this.smoothAlpha * dy + (1 - this.smoothAlpha) * this.smoothedDY;
      this.playerAngle += this.smoothedDX * this.turnSpeed;
      // Allow looking straight up/down (±90° = ±π/2 ≈ ±1.5708)
      this.playerPitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.playerPitch - this.smoothedDY * this.turnSpeed * 0.6));
      this.playerAngle = ((this.playerAngle + Math.PI) % (2 * Math.PI)) - Math.PI;
    });

    window.addEventListener('resize', () => {
      this.resizeCanvas();
    });
  }

  checkCollision(x, y) {
    const margin = 0.22;
    const pts = [[x, y], [x + margin, y], [x - margin, y], [x, y + margin], [x, y - margin]];
    for (const [px, py] of pts) {
      const r = Math.floor(py), c = Math.floor(px);
      if (r < 0 || c < 0 || r >= this.mazeH || c >= this.mazeW) return true;
      if (this.maze[r][c] === 1) return true;
    }
    return false;
  }

  update() {
    let mvx = 0, mvy = 0;
    if (this.keys['w']) {
      mvx += this.moveSpeed * Math.cos(this.playerAngle);
      mvy += this.moveSpeed * Math.sin(this.playerAngle);
    }
    if (this.keys['s']) {
      mvx -= this.moveSpeed * Math.cos(this.playerAngle);
      mvy -= this.moveSpeed * Math.sin(this.playerAngle);
    }
    if (this.keys['a']) {
      mvx += this.moveSpeed * Math.sin(this.playerAngle);
      mvy -= this.moveSpeed * Math.cos(this.playerAngle);
    }
    if (this.keys['d']) {
      mvx -= this.moveSpeed * Math.sin(this.playerAngle);
      mvy += this.moveSpeed * Math.cos(this.playerAngle);
    }

    if (mvx !== 0 || mvy !== 0) {
      const nx = this.playerX + mvx, ny = this.playerY + mvy;
      if (!this.checkCollision(nx, this.playerY)) this.playerX = nx;
      if (!this.checkCollision(this.playerX, ny)) this.playerY = ny;
    }

    const distToGoal = Math.hypot(this.playerX - this.goalX, this.playerY - this.goalY);
    if (distToGoal < 0.5 && !this.waitingReset) {
      this.waitingReset = true;
      if (this.winEl) this.winEl.style.display = 'block';
    }
  }

  render() {
    const gl = this.gl;
    if (!gl) return;

    // ユニフォームを更新
    gl.uniform2f(this.u_resolution, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.u_playerPos, this.playerX, this.playerY);
    gl.uniform1f(this.u_playerAngle, this.playerAngle);
    gl.uniform1f(this.u_playerPitch, this.playerPitch);
    gl.uniform1f(this.u_fov, this.fov);
    gl.uniform2f(this.u_goalPos, this.goalX, this.goalY);
    gl.uniform2f(this.u_goalLightPos, this.goalLightX, this.goalLightY);
    gl.uniform1f(this.u_goalLightHeight, this.goalLightHeight);
    gl.uniform3f(this.u_goalLightColor, this.goalLightColor[0], this.goalLightColor[1], this.goalLightColor[2]);
    gl.uniform2f(this.u_startLightPos, this.startLightX, this.startLightY);
    gl.uniform1f(this.u_startLightHeight, this.startLightHeight);
    gl.uniform3f(this.u_startLightColor, this.startLightColor[0], this.startLightColor[1], this.startLightColor[2]);
    gl.uniform2f(this.u_mazeSize, this.mazeW, this.mazeH);
    gl.uniform1f(this.u_maxDepth, this.maxDepth);
    gl.uniform1i(this.u_fisheyeMode, this.fisheyeMode ? 1 : 0);

    // テクスチャをバインド
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.mazeTexture);
    gl.uniform1i(this.u_mazeTexture, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.wallTexture);
    gl.uniform1i(this.u_wallTexture, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.floorTexture);
    gl.uniform1i(this.u_floorTexture, 2);

    // 描画
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  renderMinimap() {
    if (!this.debugMode || !this.minimapCtx) return;
    const ctx = this.minimapCtx;
    const s = 4;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(0, 0, this.minimap.width, this.minimap.height);
    for (let r = 0; r < this.mazeH; r++) {
      for (let c = 0; c < this.mazeW; c++) {
        ctx.fillStyle = (this.maze[r][c] === 1) ? '#333' : '#eee';
        ctx.fillRect(2 + c * s, 2 + r * s, s, s);
      }
    }
    ctx.fillStyle = '#0f0';
    ctx.beginPath();
    ctx.arc(2 + this.start.col * s + s / 2, 2 + this.start.row * s + s / 2, s / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f00';
    ctx.beginPath();
    ctx.arc(2 + this.goal.col * s + s / 2, 2 + this.goal.row * s + s / 2, s / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#00f';
    ctx.beginPath();
    ctx.arc(2 + this.playerX * s, 2 + this.playerY * s, s / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ff0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(2 + this.playerX * s, 2 + this.playerY * s);
    ctx.lineTo(2 + this.playerX * s + Math.cos(this.playerAngle) * 6, 2 + this.playerY * s + Math.sin(this.playerAngle) * 6);
    ctx.stroke();
  }

  animate() {
    this.frameCount++;
    this.update();
    this.render();
    this.renderMinimap();
    requestAnimationFrame(() => this.animate());
  }
}

window.addEventListener('load', () => {
  const urlParams = new URLSearchParams(window.location.search);

  const DEFAULT_SIZE = 5;

  let widthParam = parseInt(urlParams.get('width'));
  let heightParam = parseInt(urlParams.get('height'));

  if (!Number.isInteger(widthParam) || widthParam < 1 || widthParam > 25) {
    widthParam = DEFAULT_SIZE;
  }
  if (!Number.isInteger(heightParam) || heightParam < 1 || heightParam > 25) {
    heightParam = DEFAULT_SIZE;
  }

  let W = 2 * widthParam + 1;
  let H = 2 * heightParam + 1;

  console.log(`Generating maze: ${W}x${H} (from width=${widthParam}, height=${heightParam})`);

  const gen = new MazeGenerator(W, H);
  const maze = gen.generate();
  const {start, goal} = gen.findStartAndGoal();
  const game = new MazeGame(maze, start, goal);

  try {
    window.focus();
    document.body.focus();
  } catch (e) {}
});
