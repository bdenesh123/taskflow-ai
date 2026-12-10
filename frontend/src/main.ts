import { createApp } from "vue";
import "./style.css";
import App from "./App.vue";
import router from "./router";
import { installAuthResponseInterceptor } from "../api/client";

installAuthResponseInterceptor(router);

createApp(App).use(router).mount("#app");
