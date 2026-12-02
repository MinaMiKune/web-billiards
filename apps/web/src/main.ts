import { h, render } from "preact";
import { App } from "./App";
import "./styles.css";

const root = document.getElementById("app");
if (!root) throw new Error("找不到应用挂载节点");

render(h(App, null), root);
