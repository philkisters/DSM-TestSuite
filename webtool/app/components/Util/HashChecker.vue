<template>
  <div class="flex flex-col text-center justify-center w-2xl mx-auto">
    <h2 class="text-2xl font-bold my-2">
      Hash Checker
    </h2>
    <p class="text-center my-2 text-lg">
      Enter an ID to check if the hash matches.
    </p>
    <div class="flex justify-between gap-4">
      <UFormField
        label="Identifier"
        class="my-2 flex-grow"
        >
        <UInput
          v-model="id"
          type="text"
          placeholder="Enter ID"
          size="lg"
          class="w-full"
        />
      </UFormField>
      
      <UFormField
        label="Replication factor"
        :error="replicationValid ? undefined : 'Enter a positive whole number.'"
        class="my-2"
        v-if="showReplication"
        >
        <UInput
          v-model.number="replicationFactor"
          type="number"
          size="lg"
          min="1"
          step="1"
          />
      </UFormField>
    </div>
    <div
      v-if="replicationValid"
      class="text-lg my-2"
    >
      Resulting {{ hashes.length === 1 ? 'Hash' : 'Hashes' }}:
    </div>
    <div
      v-for="(hash, index) in hashes"
      :key="index"
      class="my-1"
    >
      <div v-if="hashes.length > 1">
        Replica {{ index + 1 }}
      </div>
      <div class="p-2 font-mono bg-muted border border-muted rounded break-all">
        <span class="text-primary">
          {{ hash.slice(0, SHORT_HASH_LENGTH) }}
        </span>
        <span>
          {{ hash.slice(SHORT_HASH_LENGTH) }}
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { replicationHashes, SHORT_HASH_LENGTH } from '~/composables/useHash'

const id = ref('')
const replicationFactor = ref<number | string>(1)

const showReplication = true

const replicationValid = computed(() =>
  typeof replicationFactor.value === 'number'
  && Number.isSafeInteger(replicationFactor.value)
  && replicationFactor.value > 0
)
const hashes = computed(() => replicationValid.value && typeof replicationFactor.value === 'number'
  ? replicationHashes(id.value, replicationFactor.value)
  : [])
</script>
