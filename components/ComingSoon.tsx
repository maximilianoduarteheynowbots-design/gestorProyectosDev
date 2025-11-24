
import React from 'react';

interface ComingSoonProps {
    title: string;
    description?: string;
}

export const ComingSoon: React.FC<ComingSoonProps> = ({ title, description }) => {
    return (
        <div className="flex flex-col items-center justify-center h-[70vh] animate-fade-in p-6 text-center">
            <div className="relative mb-8">
                <div className="absolute inset-0 bg-brand-primary blur-3xl opacity-20 rounded-full"></div>
                <div className="relative bg-gradient-to-br from-brand-primary to-brand-secondary w-24 h-24 rounded-2xl shadow-2xl flex items-center justify-center transform rotate-12 hover:rotate-0 transition-transform duration-500">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-12 w-12 text-white animate-pulse" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" />
                    </svg>
                </div>
            </div>
            
            <h2 className="text-3xl font-bold text-gray-800 dark:text-gray-100 mb-3">{title}</h2>
            <div className="h-1 w-20 bg-brand-primary rounded-full mb-6"></div>
            
            <p className="text-lg text-gray-600 dark:text-gray-300 max-w-md mb-8">
                {description || "Estamos trabajando arduamente para traerte esta funcionalidad. ¡Pronto estará disponible para potenciar tu gestión!"}
            </p>

            <div className="flex gap-2">
                <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200">
                    <span className="w-2 h-2 bg-blue-500 rounded-full mr-2 animate-bounce"></span>
                    En Desarrollo
                </span>
                <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200">
                    Próximamente
                </span>
            </div>
        </div>
    );
};
