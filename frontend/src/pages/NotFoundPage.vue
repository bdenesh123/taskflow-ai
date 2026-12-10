<script setup lang="ts">
import { FolderKanban, LayoutDashboard } from "lucide-vue-next";
</script>

<template>
  <section class="mx-auto w-full max-w-3xl px-4 py-16 sm:px-6 lg:py-24">
    <div
      class="rounded-2xl border border-border bg-surface p-8 text-center sm:p-12"
    >
      <p class="text-sm font-semibold tracking-[0.2em] text-primary">404</p>
      <h1 class="mt-4 text-3xl font-semibold tracking-tight">
        Page not found
      </h1>
      <p class="mx-auto mt-3 max-w-md text-sm text-muted">
        The page you requested could not be found. Check the address or use one
        of the links below to continue.
      </p>

      <nav
        aria-label="Not-found recovery"
        class="mt-8 flex flex-col justify-center gap-3 sm:flex-row"
      >
        <RouterLink
          to="/"
          class="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-80"
        >
          <LayoutDashboard :size="18" aria-hidden="true" />
          Dashboard
        </RouterLink>
        <RouterLink
          to="/projects"
          class="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-medium text-foreground transition hover:bg-surface"
        >
          <FolderKanban :size="18" aria-hidden="true" />
          Projects
        </RouterLink>
      </nav>
    </div>
  </section>
</template>
