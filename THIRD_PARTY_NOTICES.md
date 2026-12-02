# 第三方声明与程序化素材许可

## 第三方软件

本项目通过 npm 使用下列直接依赖和主要开发工具。各组件版权归其作者所有；下表是许可概览，不替代依赖包内随附的完整版权和许可文本。间接依赖的版本与许可以锁文件和实际发布包为准，构建或再分发时应保留相关 notices。

| 组件                                    | 用途                   | 许可       |
| --------------------------------------- | ---------------------- | ---------- |
| Three.js（含 `@types/three`）           | WebGL 3D 渲染与类型    | MIT        |
| Rapier / `@dimforge/rapier2d-compat`    | WASM 刚体物理          | Apache-2.0 |
| Preact                                  | 浏览器界面             | MIT        |
| Vite                                    | 开发服务器与静态构建   | MIT        |
| `ws`（含 `@types/ws`）                  | Node.js WebSocket 服务 | MIT        |
| Zod                                     | 协议、结果和输入校验   | MIT        |
| TypeScript                              | 类型检查与开发工具     | Apache-2.0 |
| ESLint、typescript-eslint、`@eslint/js` | 静态检查               | MIT        |
| Vitest                                  | 单元与集成测试         | MIT        |
| Playwright / `@playwright/test`         | 浏览器 E2E             | Apache-2.0 |
| tsup、tsx                               | 服务构建与开发运行     | MIT        |
| Prettier                                | 代码格式工具           | MIT        |

相关上游项目与许可入口：

- Three.js: <https://github.com/mrdoob/three.js/blob/dev/LICENSE>
- Rapier: <https://github.com/dimforge/rapier/blob/master/LICENSE>
- Preact: <https://github.com/preactjs/preact/blob/main/LICENSE>
- Vite: <https://github.com/vitejs/vite/blob/main/LICENSE>
- ws: <https://github.com/websockets/ws/blob/master/LICENSE>
- Zod: <https://github.com/colinhacks/zod/blob/main/LICENSE>
- Playwright: <https://github.com/microsoft/playwright/blob/main/LICENSE>
- TypeScript: <https://github.com/microsoft/TypeScript/blob/main/LICENSE.txt>

若上游分支、版本或许可发生变化，以安装版本中的 `LICENSE`/`NOTICE` 为最终依据。Apache-2.0 组件的 NOTICE（如有）也必须随对应分发保留。

## 运行时素材来源

所有随应用运行时生成的台球、球桌、袋口和场景几何，程序化贴图，以及碰撞、界面等音频，均由本项目代码生成或合成。项目不分发外部模型、贴图或录音素材，不引用素材 CDN，也不包含已知未获授权的第三方美术或音频。第三方程序库本身不因这段声明而改变许可。

## 程序化素材的 CC0 1.0 声明

在法律允许的最大范围内，Web Billiards contributors 已将本项目原创、程序化生成且随本项目提供的模型、贴图、图形和音频素材的著作权及相关权利，依据 **Creative Commons CC0 1.0 Universal** 予以放弃，允许任何人为任何目的复制、修改、分发和使用，包括商业用途，且无需署名或许可费。

若某一司法辖区不允许完全放弃上述权利，则在法律允许范围内，贡献者授予全球、永久、不可撤销、非独占、免版税且可再许可的使用、复制、修改和分发许可。使用者仍应遵守适用的商标、隐私及其他非著作权法律。

CC0 1.0 法律文本：<https://creativecommons.org/publicdomain/zero/1.0/legalcode>。

本 CC0 声明只覆盖上述项目原创程序化素材。**项目源代码使用根目录 `LICENSE` 中的 MIT License；Three.js、Rapier、Preact、Vite、ws、Zod 及其他第三方软件继续使用各自许可。**
