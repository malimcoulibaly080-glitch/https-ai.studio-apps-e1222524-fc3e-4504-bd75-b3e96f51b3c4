import React from 'react';

interface SupabaseSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnectionSuccess?: () => void;
}

/**
 * Pour la sécurité de la plateforme commerciale BKO-Livraison,
 * aucune information SQL, table PostgreSQL ou configuration technique
 * n'est exposée dans l'interface utilisateur.
 */
export const SupabaseSetupModal: React.FC<SupabaseSetupModalProps> = () => null;
