<p align="center">
  <img src="client/public/assets/oda_logo.png" alt="Optimum Data Analytics Logo">
  <h1 align="center">LibreChat — Optimum Data Analytics (ODA) Edition</h1>
</p>

<p align="center">
  <strong>Optimum Data Analytics Custom AI Chat Platform</strong>
</p>

---

## 🚀 Overview

This repository contains a highly customized version of **LibreChat** optimized specifically for **Optimum Data Analytics (ODA)**. It integrates enterprise-grade features such as an automatic PII and secret masking layer for strict data privacy, unified AI endpoints, Model Context Protocol (MCP) integrations, custom agents, and a dedicated standalone Admin Panel.

---

## ✨ Features

- 🛡️ **PII & Credentials Masking Layer (PII Shield)**:
  - Automatically detects and masks sensitive personal data (emails, phones, etc.) and confidential credentials (such as GitHub, Slack, Google, Stripe, and OpenAI API tokens) in user prompts.
  - Performs real-time streaming unmasking on model completions.
  - Ensures data is written back to the database in its unmasked format, maintaining consistency while keeping remote LLMs completely unaware of sensitive information.

---

## 🛠️ Step-by-Step Installation & Setup

Follow these simple steps to run the containerized ODA LibreChat platform:

### 1. Prerequisites
Ensure you have **Docker** and **Docker Compose** installed on your system.

### 2. Clone the Repository
```bash
git clone https://github.com/Avishkar-Kabadi/librechat.git
cd librechat
```

### 3. Environment Configuration

#### Main Environment Setup (`.env`)
Duplicate `.env.example` to create your `.env` file:
```bash
cp .env.example .env
```
Open `.env` and set your MongoDB connection, Admin Panel URI, and other variables:
```env
# MongoDB Connection (use database connection string)
MONGO_URI=your-mongodb-connection-uri-here

# Standalone Admin Panel URI
ADMIN_PANEL_URL=http://localhost:3000

# Server Port
PORT=3080
```

#### PII Masking Configuration (`pii.env`)
Create a `pii.env` file in the root directory to configure masking encryption:
```env
# Encryption keys for the PII token vault
CREDS_KEY=your-32-byte-hex-encryption-key-here
CREDS_IV=your-16-byte-hex-initialization-vector-here

# Toggles for masking features
PII_MASKING_ENABLED=true
CREDENTIAL_MASKING_ENABLED=true
MASKING_VAULT_TTL=86400
```

### 4. Run the Application
Start the containerized services in the background:
```bash
# Pull all necessary images and start the application
docker compose up -d
```
This will automatically pull all required pre-built Docker images (including the customized ODA LibreChat API, standalone Admin Panel, Meilisearch, and Vector databases) and run the complete app.

---

## 👑 Standalone Admin Panel

The **Admin Panel** for the ODA LibreChat instance functions as a **standalone client application**. It handles role permissions, system monitoring, and masking rules separately from the chat interface.

- **Default Standalone URI**: [http://localhost:3000](http://localhost:3000) (or [http://localhost:3001](http://localhost:3001) depending on deployment configuration)
- **Configuration**: Change the default URI by updating the `ADMIN_PANEL_URL` variable inside your `.env` file.
