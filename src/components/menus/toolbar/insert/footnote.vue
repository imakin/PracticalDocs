<template>
  <!--
    The command is called, not handed over: as the handler it was given the button's click event,
    which it takes as the footnote's text, so every new footnote began as "[object PointerEvent]".
  -->
  <menus-button
    ico="footnote"
    :text="t('insert.footnote')"
    huge
    @menu-click="editor?.commands.addFootnote()"
  />
</template>

<script setup>
const editor = inject('editor')
</script>
