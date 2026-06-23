# KeeWeb — Zero-Knowledge Password Manager

KeeWeb is an enterprise-grade, highly secure password management application built with a **Zero-Knowledge Architecture**. The core philosophy of this project is that the server must never be able to read user vault data. All encryption and decryption operations occur entirely within the user's browser (client-side) using their master password, while the backend is strictly responsible for secure storage, authentication, and synchronization.

---

## 🔒 Security Architecture & Cryptography

This project implements rigorous cryptographic standards derived directly from the application logic:

*   **Zero-Knowledge Vaults:** Vault payloads are encrypted on the frontend using **AES-256-GCM**. The backend only receives and stores unreadable ciphertext blobs.
*   **Key Derivation:** The master password is never sent to the server. It is hashed on the client-side, and then verified on the server-side using **Argon2id** to defend against brute-force and rainbow table attacks.
*   **Dual-Encryption Escrow System:** An admin-facilitated vault recovery system is implemented using **RSA-4096** asymmetric cryptography. Vault keys can be securely escrowed without compromising the zero-knowledge guarantee.
*   **Authentication & Session Management:**
    *   Strictly issues HTTP-only, Secure, and SameSite-Strict cookies for JWT Access and Refresh tokens.
    *   Implements the Double-Submit Cookie pattern for **CSRF** protection.
    *   WebSocket sessions are revalidated continuously, and invalid sessions are forcefully disconnected.
*   **Multi-Factor Authentication (MFA):** HMAC-based Time-based One Time Passwords (TOTP) ensure an extra layer of login security.
*   **Infrastructure Defense:** Configured with reverse proxy rate-limiting, explicit API security headers, Content Security Policies (CSP), and proxy trust management.

---

## 🏗️ Project Structure

The repository is structured as a decoupled application containing three main components:

### 1. Client Application
A modern, responsive Progressive Web App (PWA).
*   **Framework:** React powered by Vite.
*   **Styling:** Tailwind CSS with Lucide React icons.
*   **State Management:** React Context API.
*   **PWA Integration:** Custom Service Worker utilizing a Cache-First strategy for static assets and Stale-While-Revalidate for the app shell, completely isolating secure API routes from being cached.

### 2. API Server
A robust RESTful API and WebSocket server.
*   **Framework:** Node.js with Express.
*   **Database:** MongoDB with Mongoose ODM.
*   **Controllers & Routes:** Separated by concern (Authentication, User, Admin).
*   **Services:** Contains the core cryptographic, audit, and business logic.
*   **Real-time:** Socket WebSockets for immediate vault updates and forced session logouts.

### 3. Reverse Proxy
Production-ready web server configuration.
*   Enforces HTTP to HTTPS redirection (TLS 1.2/1.3).
*   Implements strict Memory Zones for Rate Limiting.
*   Serves compiled static assets with aggressive caching, while proxying API traffic to the backend.

---

## 🚀 Local Development Setup

To run KeeWeb locally for development, you will need to start both the Client and API servers concurrently.

### Prerequisites
*   Node.js
*   MongoDB Instance

### Setup Instructions
1.  **Backend:** Install dependencies via your package manager, duplicate your environment template to configure your local MongoDB connection, and start the development server.
2.  **Frontend:** Install dependencies via your package manager, ensure your environment variables point to your local API URL, and start the development server.

---

## 🌍 Production Deployment Checklist

KeeWeb is pre-configured for secure production deployment. Before launching, ensure you complete the following:

1.  **Environment Configuration:** Update your client environment to use your live API URL and compile the production build. Configure the backend environment for production mode.
2.  **Secret Rotation:** Generate fresh, 64-character random strings for your JWT tokens, Two-Factor secrets, and Audit Log secrets.
3.  **Database Security:** Ensure your MongoDB connection uses a newly created, least-privilege database user (not the root administrator).
4.  **Escrow Keys (Optional):** If using the Vault Recovery feature, generate a production RSA-4096 keypair for the admin private key.
5.  **Domain & SSL:** Update your reverse proxy configuration with your actual domain and generate Let's Encrypt SSL certificates.

---

## 📝 Scripts & Tooling

*   **PWA Icons:** The repository includes an automated script to generate all required PWA manifest icons from your base vector logo.
*   **Security Audits:** Scripts are provided to run dependency vulnerability scans across all project workspaces.
